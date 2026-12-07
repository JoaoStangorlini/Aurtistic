// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useRef, useEffect, useLayoutEffect, useCallback, useState, useMemo } from 'react';
import { useStudio } from './StudioContext';
import { type StudioDrawingLayer, type StudioImageLayer, type StudioLayer, type StudioShapeLayer, type StudioSlide, type StudioTextLayer } from './types';
import { renderSlideToCanvas } from '../lib/canvas-renderer';
import { useOrganizationBrand } from './OrganizationBrandProvider';
import { getOrgQuickSwatches } from '../lib/org-brand-tokens';
import { StudioVaultBrowserModal, type VaultBrowserSelectedItem } from './StudioVaultBrowserModal';
import {
  computeCroppedBoxFromFullBox,
  computeFullImageBoxFromCrop,
  computeRotatedResize,
  computeSmartSpacing,
  getRotatedLayerAabb,
  isPointInRotatedLayer,
  rectsIntersect,
  stagePointToDrawingLayerLocal,
  type ResizeHandleType,
  type SmartSpacingGuide,
} from '../lib/stage-geometry';
import {
  isLayerEffectivelyLocked as checkLayerLocked,
  isLayerEffectivelyVisible as checkLayerVisible,
} from '../lib/folder-utils';
import { StudioInlineTextEditor } from './StudioInlineTextEditor';
import { SlideThumbnail } from './StudioCarouselStrip';
import { drawSingleBrushStroke } from '../lib/drawing-renderer';
import { CANONICAL_RDP_EPSILON, simplifyStrokePoints } from '../lib/stroke-simplify';

interface ContextMenuState {
  isOpen: boolean;
  x: number;
  y: number;
  layerId: string | null;
  targetKind: 'layer' | 'slide-bg';
}

const IDV_COLOR_TAG_TEST_RE = /\[([rbgypcw]):([^\]]+)\]/i;
const IDV_COLOR_TAG_RE = /\[([rbgypcw]):([^\]]+)\]/gi;

interface MarqueeBox {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
}

interface ActivePointerInfo {
  clientX: number;
  clientY: number;
}

export function StudioCanvasStage({
  stageBounds,
}: {
  stageBounds?: { top: number; right: number; bottom: number; left: number };
} = {}) {
  const {
    slides,
    activeSlide,
    aspectRatio,
    resolvedFormat,
    selectedLayerId,
    selectedLayerIds,
    setSelectedLayerId,
    setSelectedLayerIds,
    toggleLayerSelection,
    updateLayer,
    updateLayersBatch,
    removeLayer,
    removeLayersBatch,
    duplicateLayer,
    duplicateLayersBatch,
    bringLayerForward,
    sendLayerBackward,
    centerLayerOnStage,
    moveLayerToSlide,
    toggleLayerLock,
    resetLayerTransform,
    enterCropMode,
    applyCrop,
    cancelCrop,
    resetCrop,
    activeOverlay,
    goldenSpiralQuadrant,
    showCompositionTips,
    snapEnabled,
    isHandTool,
    viewportZoom,
    setViewportZoom,
    viewportPan,
    setViewportPan,
    commitHistorySnapshot,
    beginGestureSnapshot,
    commitGestureSnapshot,
    activeSliderId,
    updateSlide,
    editingTextLayerId,
    setEditingTextLayerId,
    groupSelectedLayers,
    ungroupSelectedLayers,
    fitImageIntoShape,
    fitTextIntoShape,
    unfitFromShape,
    mergeSelectedLayers,
    orgSlug,
    organizationId,
    scope,
    isBrushMode,
    activeBrush,
    brushColor,
    brushSize,
    brushOpacity,
    setBrushDrawerCollapsed,
    appendBrushStroke,
    compareMode,
    compareSplitX,
    setCompareSplitX,
    isEyedropperActive,
    applyPickedEyedropperColor,
    resetViewport,
    setActiveSlideId,
    addSlide,
    duplicateSlide,
    removeSlide,
    reorderSlides,
    canUndo,
    canRedo,
    undo,
    redo,
  } = useStudio();
  const { tokens } = useOrganizationBrand();

  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [slideMenuOpen, setSlideMenuOpen] = useState(false);
  const [dragSlideIdx, setDragSlideIdx] = useState<number | null>(null);
  const slideMenuRef = useRef<HTMLDivElement | null>(null);
  const backdropPointerRef = useRef<{ pointerId: number; startX: number; startY: number } | null>(null);
  const [eyedropperPreview, setEyedropperPreview] = useState<{ x: number; y: number; hex: string } | null>(null);

  useEffect(() => {
    if (!slideMenuOpen) return;
    const onOutside = (e: PointerEvent) => {
      if (slideMenuRef.current && !slideMenuRef.current.contains(e.target as Node)) {
        setSlideMenuOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSlideMenuOpen(false);
    };
    window.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onEsc);
    return () => {
      window.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onEsc);
    };
  }, [slideMenuOpen]);

  useEffect(() => {
    if (!isEyedropperActive) setEyedropperPreview(null);
  }, [isEyedropperActive]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const brushOverlayRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageOuterRef = useRef<HTMLDivElement | null>(null);
  const isPaintingStrokeRef = useRef(false);
  const activeStrokePointsRef = useRef<{ x: number; y: number }[]>([]);
  const activeStrokeSeedRef = useRef<number>(1337);

  // ResizeObserver: trava o palco em proporção exata com teto seguro de 1440px (zero letterbox)
  const dims = useMemo(
    () => ({
      width: resolvedFormat.editWidth,
      height: resolvedFormat.editHeight,
      label: resolvedFormat.label,
      cssAspect: resolvedFormat.cssAspect,
    }),
    [resolvedFormat.editWidth, resolvedFormat.editHeight, resolvedFormat.label, resolvedFormat.cssAspect]
  );
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 360,
    height: Math.round((360 * dims.height) / dims.width),
  });

  useEffect(() => {
    const outer = stageOuterRef.current;
    if (!outer) return;

    const computeFit = () => {
      const style = window.getComputedStyle(outer);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      const extraTop = 44; // espaço para pílula 1 / N acima do canvas
      const extraSide = stageBounds ? Math.min(48, Math.round((stageBounds.left + stageBounds.right) * 0.04)) : 0;
      const availW = Math.max(120, outer.clientWidth - padX - extraSide);
      const availH = Math.max(120, outer.clientHeight - padY - extraTop - (showCompositionTips ? 40 : 0));
      const targetRatio = dims.width / dims.height;

      let fitW = availW;
      let fitH = fitW / targetRatio;
      if (fitH > availH) {
        fitH = availH;
        fitW = fitH * targetRatio;
      }
      setStageSize({
        width: Math.max(120, Math.floor(fitW)),
        height: Math.max(120, Math.floor(fitH)),
      });
    };

    computeFit();
    const ro = new ResizeObserver(computeFit);
    ro.observe(outer);
    return () => ro.disconnect();
  }, [dims.width, dims.height, showCompositionTips, stageBounds]);

  // Estados de manipulação
  const [isDraggingBody, setIsDraggingBody] = useState(false);
  const [isPanningViewport, setIsPanningViewport] = useState(false);
  const [resizingHandle, setResizingHandle] = useState<ResizeHandleType | null>(null);
  const [groupScalingCorner, setGroupScalingCorner] = useState<'nw' | 'ne' | 'se' | 'sw' | null>(null);
  const [isRotating, setIsRotating] = useState(false);
  const [cropDragHandle, setCropDragHandle] = useState<ResizeHandleType | null>(null);
  const cropDragStartRef = useRef<{
    startX: number;
    startY: number;
    fullBox: { x: number; y: number; width: number; height: number };
    origCrop: { x: number; y: number; width: number; height: number };
    rotation: number;
    aspect: 'free' | '1:1' | '4:5' | '16:9';
  } | null>(null);
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null);
  const [snapGuides, setSnapGuides] = useState<{ x?: number; y?: number }>({});
  const [spacingGuides, setSpacingGuides] = useState<SmartSpacingGuide[]>([]);

  // Guardrails de histórico + ponteiros multi-touch
  const gestureStartSlidesRef = useRef<StudioSlide[] | null>(null);
  const gestureMutatedRef = useRef<boolean>(false);
  const panStartRef = useRef<{ clientX: number; clientY: number; origPanX: number; origPanY: number } | null>(null);
  const activePointersRef = useRef<Map<number, ActivePointerInfo>>(new Map());
  const pinchStateRef = useRef<{
    targetLayerId: string | null;
    initDist: number;
    initAngle: number;
    origW: number;
    origH: number;
    origCx: number;
    origCy: number;
    origRotation: number;
    origZoom: number;
  } | null>(null);

  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    isOpen: false,
    x: 0,
    y: 0,
    layerId: null,
    targetKind: 'layer',
  });
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const moveTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moveSubmenuRef = useRef<HTMLDivElement | null>(null);
  const moveSubmenuCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [clampedMenuPos, setClampedMenuPos] = useState<{ left: number; top: number }>({ left: 10, top: 10 });
  const [isMoveSubmenuOpen, setIsMoveSubmenuOpen] = useState(false);
  const [submenuPos, setSubmenuPos] = useState<{ left: number; top: number }>({ left: 10, top: 10 });
  const [moveToast, setMoveToast] = useState<string | null>(null);
  const moveToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [stripIdvTagsOnSolidColor, setStripIdvTagsOnSolidColor] = useState(true);
  const [contextColorNotice, setContextColorNotice] = useState<string | null>(null);
  const colorUndoBaseRef = useRef<StudioSlide[] | null>(null);
  const textOverflowCacheRef = useRef<Map<string, number>>(new Map());
  const [vaultTargetShapeId, setVaultTargetShapeId] = useState<string | null>(null);
  const [frameAdjustShapeId, setFrameAdjustShapeId] = useState<string | null>(null);

  const longPressTimerRef = useRef<NodeJS.Timeout | null>(null);
  const pointerStartPosRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const dragStartRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origFontSize?: number;
    rotation: number;
    aspectRatio: number;
    groupOrigins?: Map<string, { x: number; y: number }>;
  } | null>(null);
  const groupScaleRef = useRef<{
    anchorX: number;
    anchorY: number;
    startDist: number;
    layers: { id: string; x: number; y: number; width: number; height: number; fontSize?: number }[];
  } | null>(null);

  const repaintRef = useRef<(() => void) | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const isInteractive = isDraggingBody || Boolean(resizingHandle) || isRotating || Boolean(activeSliderId) || isDraggingSplit;

  const folderMaps = useMemo(() => {
    const folders = activeSlide.folders || [];
    const hidden = new Set(folders.filter((f) => !f.visible).map((f) => f.id));
    const locked = new Set(folders.filter((f) => f.locked).map((f) => f.id));
    const groups = new Set(folders.filter((f) => f.isGroup).map((f) => f.id));
    return { hidden, locked, groups };
  }, [activeSlide.folders]);

  const isLayerEffectivelyVisible = useCallback(
    (l: StudioLayer) => checkLayerVisible(l, activeSlide.folders),
    [activeSlide.folders]
  );

  const isLayerEffectivelyLocked = useCallback(
    (l: StudioLayer) => checkLayerLocked(l, activeSlide.folders),
    [activeSlide.folders]
  );

  const repaint = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeSlide) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const baseOpts = {
      onNeedRepaint: () => repaintRef.current?.(),
      interactive: isInteractive,
      editingTextLayerId,
      onTextHeightOverflow:
        !isInteractive && !editingTextLayerId
          ? (layerId: string, requiredNormHeight: number) => {
              const target = activeSlide.layers.find((l) => l.id === layerId && l.type === 'text') as StudioTextLayer | undefined;
              if (!target) return;
              const cacheKey = `${target.id}:${target.text}:${target.fontSize}:${target.width}`;
              const lastNotified = textOverflowCacheRef.current.get(cacheKey);
              if (lastNotified !== undefined && lastNotified >= requiredNormHeight) return;
              if (requiredNormHeight > target.height + 0.012) {
                textOverflowCacheRef.current.set(cacheKey, requiredNormHeight);
                updateLayer(layerId, { height: requiredNormHeight });
              }
            }
          : undefined,
    };
    if (compareMode === 'hold') {
      renderSlideToCanvas(ctx, activeSlide, dims.width, dims.height, tokens, {
        ...baseOpts,
        bypassPhotoFilters: true,
      });
      return;
    }
    if (compareMode === 'split') {
      renderSlideToCanvas(ctx, activeSlide, dims.width, dims.height, tokens, baseOpts);
      const splitPx = Math.max(0, Math.min(dims.width, Math.round(compareSplitX * dims.width)));
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitPx, dims.height);
      ctx.clip();
      renderSlideToCanvas(ctx, activeSlide, dims.width, dims.height, tokens, {
        ...baseOpts,
        bypassPhotoFilters: true,
      });
      ctx.restore();
      return;
    }
    renderSlideToCanvas(ctx, activeSlide, dims.width, dims.height, tokens, baseOpts);
  }, [activeSlide, dims.width, dims.height, tokens, isInteractive, editingTextLayerId, compareMode, compareSplitX, updateLayer]);

  useEffect(() => {
    repaintRef.current = repaint;
  }, [repaint]);

  useEffect(() => {
    if (rafIdRef.current !== null) cancelAnimationFrame(rafIdRef.current);
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null;
      repaint();
    });
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, [repaint]);

  const flushPendingColorUndo = useCallback(() => {
    if (colorUndoBaseRef.current) {
      commitHistorySnapshot(colorUndoBaseRef.current, 'Cor rápida');
      colorUndoBaseRef.current = null;
    }
  }, [commitHistorySnapshot]);

  const applyQuickColor = useCallback(
    (
      hex: string,
      commitImmediately: boolean,
      targetKind: 'layer' | 'slide-bg',
      ctxLayer: StudioLayer | null
    ) => {
      if (commitImmediately) {
        commitHistorySnapshot(slides, 'Cor rápida');
        colorUndoBaseRef.current = null;
      } else if (!colorUndoBaseRef.current) {
        colorUndoBaseRef.current = slides;
      }

      if (targetKind === 'slide-bg') {
        updateSlide(activeSlide.id, { backgroundColor: hex, backgroundGradient: undefined });
        return;
      }
      if (!ctxLayer) return;

      if (ctxLayer.type === 'text') {
        const hadTags = IDV_COLOR_TAG_TEST_RE.test(ctxLayer.text || '');
        if (hadTags && stripIdvTagsOnSolidColor) {
          const cleanedText = (ctxLayer.text || '').replace(IDV_COLOR_TAG_RE, '$2');
          updateLayer(ctxLayer.id, { color: hex, text: cleanedText });
          if (commitImmediately) {
            setContextColorNotice('Tags de cor IDV removidas para aplicar cor sólida (Ctrl+Z desfaz).');
          }
        } else {
          updateLayer(ctxLayer.id, { color: hex });
        }
      } else if (ctxLayer.type === 'shape') {
        updateLayer(ctxLayer.id, { fillColor: hex });
      } else if (ctxLayer.type === 'logo') {
        updateLayer(ctxLayer.id, { tintColor: hex, monochrome: true });
      } else if (ctxLayer.type === 'math') {
        updateLayer(ctxLayer.id, { color: hex });
      } else if (ctxLayer.type === 'drawing') {
        const dl = ctxLayer as StudioDrawingLayer;
        updateLayer(dl.id, {
          strokes: dl.strokes.map((s) => (s.brush === 'eraser' ? s : { ...s, color: hex })),
        });
      }
    },
    [activeSlide.id, commitHistorySnapshot, slides, stripIdvTagsOnSolidColor, updateLayer, updateSlide]
  );

  const clearMoveSubmenuTimer = useCallback(() => {
    if (moveSubmenuCloseTimerRef.current) {
      clearTimeout(moveSubmenuCloseTimerRef.current);
      moveSubmenuCloseTimerRef.current = null;
    }
  }, []);

  const openMoveSubmenu = useCallback(() => {
    clearMoveSubmenuTimer();
    setIsMoveSubmenuOpen(true);
  }, [clearMoveSubmenuTimer]);

  const scheduleCloseMoveSubmenu = useCallback(() => {
    clearMoveSubmenuTimer();
    moveSubmenuCloseTimerRef.current = setTimeout(() => {
      setIsMoveSubmenuOpen(false);
    }, 160);
  }, [clearMoveSubmenuTimer]);

  const handleMoveToSlide = useCallback(
    (layerId: string, targetSlideId: string | 'new') => {
      const result = moveLayerToSlide(layerId, targetSlideId);
      clearMoveSubmenuTimer();
      setIsMoveSubmenuOpen(false);
      setContextMenu((p) => ({ ...p, isOpen: false }));
      if (!result) return;
      const destLabel = result.targetTitle.startsWith('Tela ') ? `a ${result.targetTitle}` : result.targetTitle;
      setMoveToast(`${result.layerName} movido para ${destLabel}`);
      if (moveToastTimerRef.current) clearTimeout(moveToastTimerRef.current);
      moveToastTimerRef.current = setTimeout(() => setMoveToast(null), 2800);
    },
    [moveLayerToSlide, clearMoveSubmenuTimer]
  );

  useEffect(() => {
    return () => {
      clearMoveSubmenuTimer();
      if (moveToastTimerRef.current) clearTimeout(moveToastTimerRef.current);
    };
  }, [clearMoveSubmenuTimer]);

  useEffect(() => {
    if (!contextMenu.isOpen) {
      flushPendingColorUndo();
      setContextColorNotice(null);
      setIsMoveSubmenuOpen(false);
      clearMoveSubmenuTimer();
      return;
    }
    const handleOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      const insideMain = contextMenuRef.current?.contains(target);
      const insideSub = moveSubmenuRef.current?.contains(target);
      if (!insideMain && !insideSub) {
        flushPendingColorUndo();
        setIsMoveSubmenuOpen(false);
        setContextMenu((prev) => ({ ...prev, isOpen: false }));
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        flushPendingColorUndo();
        setIsMoveSubmenuOpen(false);
        setContextMenu((prev) => ({ ...prev, isOpen: false }));
      }
    };
    window.addEventListener('pointerdown', handleOutsidePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('pointerdown', handleOutsidePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [contextMenu.isOpen, flushPendingColorUndo, clearMoveSubmenuTimer]);

  useLayoutEffect(() => {
    if (!contextMenu.isOpen || typeof window === 'undefined') return;
    const el = contextMenuRef.current;
    const rect = el?.getBoundingClientRect();
    const menuW = rect?.width || 228;
    const menuH = rect?.height || 340;
    setClampedMenuPos({
      left: Math.max(8, Math.min(window.innerWidth - menuW - 8, contextMenu.x)),
      top: Math.max(8, Math.min(window.innerHeight - menuH - 8, contextMenu.y)),
    });
  }, [contextMenu.isOpen, contextMenu.x, contextMenu.y, contextMenu.targetKind, contextMenu.layerId, contextColorNotice]);

  useLayoutEffect(() => {
    if (!contextMenu.isOpen || !isMoveSubmenuOpen || typeof window === 'undefined') return;
    const menuEl = contextMenuRef.current;
    const triggerEl = moveTriggerRef.current;
    const subEl = moveSubmenuRef.current;
    if (!menuEl || !triggerEl) return;

    const menuRect = menuEl.getBoundingClientRect();
    const triggerRect = triggerEl.getBoundingClientRect();
    const subRect = subEl?.getBoundingClientRect();
    const subW = subRect?.width || 220;
    const subH = subRect?.height || 200;

    let left = menuRect.right + 4;
    if (left + subW > window.innerWidth - 8) {
      left = Math.max(8, menuRect.left - subW - 4);
    }
    const top = Math.max(8, Math.min(window.innerHeight - subH - 8, triggerRect.top - 6));
    setSubmenuPos({ left, top });
  }, [contextMenu.isOpen, isMoveSubmenuOpen, clampedMenuPos, slides.length]);

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const toNormalizedCoords = (clientX: number, clientY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: (clientX - rect.left) / rect.width,
      y: (clientY - rect.top) / rect.height,
      rect,
    };
  };

  // Inicializa gesto 2-dedos revertendo eventual micro-deslocamento do 1º dedo
  const enterTwoFingerPinch = useCallback(() => {
    clearLongPress();
    setIsDraggingBody(false);
    setResizingHandle(null);
    setGroupScalingCorner(null);
    groupScaleRef.current = null;
    setIsRotating(false);
    setCropDragHandle(null);
    cropDragStartRef.current = null;
    setMarquee(null);
    setSnapGuides({});
    setSpacingGuides([]);

    // Reverte micro-deslocamento acidental da transição 1 -> 2 dedos
    let baseSlide = activeSlide;
    if (gestureMutatedRef.current && gestureStartSlidesRef.current) {
      const reverted = gestureStartSlidesRef.current.find((s) => s.id === activeSlide.id);
      if (reverted) {
        baseSlide = reverted;
        updateSlide(activeSlide.id, { layers: reverted.layers });
        gestureMutatedRef.current = false;
      }
    } else if (!gestureStartSlidesRef.current) {
      gestureStartSlidesRef.current = slides;
    }

    const pts = Array.from(activePointersRef.current.values());
    if (pts.length < 2) return;
    const [p1, p2] = pts;
    const dist = Math.max(10, Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY));
    const angle = Math.atan2(p2.clientY - p1.clientY, p2.clientX - p1.clientX);

    const target = !isHandTool && selectedLayerId
      ? baseSlide.layers.find((l) => l.id === selectedLayerId && !isLayerEffectivelyLocked(l))
      : null;

    pinchStateRef.current = {
      targetLayerId: target ? target.id : null,
      initDist: dist,
      initAngle: angle,
      origW: target?.width ?? 0,
      origH: target?.height ?? 0,
      origCx: target ? target.x + target.width / 2 : 0.5,
      origCy: target ? target.y + target.height / 2 : 0.5,
      origRotation: target?.rotation ?? 0,
      origZoom: viewportZoom,
    };
  }, [activeSlide, clearLongPress, isHandTool, selectedLayerId, slides, updateSlide, viewportZoom]);

  // ─────────────────────────────────────────────────────────────────────────────
  // Pointer Down no Canvas/Palco
  // ─────────────────────────────────────────────────────────────────────────────
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 2) return;
    activePointersRef.current.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });

    if (contextMenu.isOpen) {
      setContextMenu((prev) => ({ ...prev, isOpen: false }));
    }

    // Transição 1 -> 2 dedos: cancela traço acidental e entra em Pinça/Rotação nativa
    if (activePointersRef.current.size === 2) {
      if (isPaintingStrokeRef.current) {
        isPaintingStrokeRef.current = false;
        activeStrokePointsRef.current = [];
        const ov = brushOverlayRef.current;
        if (ov) ov.getContext('2d')?.clearRect(0, 0, ov.width, ov.height);
      }
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      enterTwoFingerPinch();
      return;
    }
    if (activePointersRef.current.size > 2) return;

    // Modo Visualização Livre (Hand Tool)
    if (isHandTool) {
      clearLongPress();
      setIsPanningViewport(true);
      panStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        origPanX: viewportPan.x,
        origPanY: viewportPan.y,
      };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    const norm = toNormalizedCoords(e.clientX, e.clientY);
    if (!norm) return;
    const { x: clickX, y: clickY } = norm;

    // Se houver recorte ativo, clicar fora da moldura aplica o recorte
    const activeCropLayer = activeSlide.layers.find(
      (l): l is StudioImageLayer => l.type === 'image' && Boolean(l.cropRect?.active)
    );
    if (activeCropLayer) {
      applyCrop(activeCropLayer.id);
      return;
    }

    // Modo Conta-gotas (S2)
    if (isEyedropperActive) {
      e.preventDefault();
      e.stopPropagation();
      const canvas = canvasRef.current;
      let hex = '#FFFFFF';
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          try {
            const px = Math.max(0, Math.min(dims.width - 1, Math.round(clickX * dims.width)));
            const py = Math.max(0, Math.min(dims.height - 1, Math.round(clickY * dims.height)));
            const data = ctx.getImageData(px, py, 1, 1).data;
            hex = `#${[data[0], data[1], data[2]].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
          } catch {
            // Canvas taint fallback seguro
          }
        }
      }
      setEyedropperPreview(null);
      applyPickedEyedropperColor(hex);
      return;
    }

    // Modo Pincel 60fps no Overlay Canvas
    if (isBrushMode) {
      clearLongPress();
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      setBrushDrawerCollapsed(true);
      isPaintingStrokeRef.current = true;
      activeStrokePointsRef.current = [{ x: clickX, y: clickY }];
      activeStrokeSeedRef.current = (Date.now() ^ Math.floor(clickX * 9999)) >>> 0;
      const ov = brushOverlayRef.current;
      if (ov) {
        const oCtx = ov.getContext('2d');
        if (oCtx) {
          oCtx.clearRect(0, 0, ov.width, ov.height);
          drawSingleBrushStroke(
            oCtx,
            {
              id: 'preview',
              brush: activeBrush === 'eraser' ? 'pen' : activeBrush,
              color: activeBrush === 'eraser' ? 'rgba(255, 80, 80, 0.55)' : brushColor,
              size: brushSize,
              opacity: activeBrush === 'eraser' ? 0.65 : brushOpacity / 100,
              points: activeStrokePointsRef.current,
              seed: activeStrokeSeedRef.current,
            },
            ov.width,
            ov.height,
            ov.width / Math.max(1, dims.width)
          );
        }
      }
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    // Hit test considerando rotação e visibilidade da pasta
    const reversed = [...activeSlide.layers].reverse();
    const hit = reversed.find((l) => isLayerEffectivelyVisible(l) && isPointInRotatedLayer(clickX, clickY, l));
    pointerStartPosRef.current = { clientX: e.clientX, clientY: e.clientY };

    // Shift + Arrastar ou clique no vazio / camada ou pasta travada -> Caixa de Seleção (Marquee)
    if (!hit || isLayerEffectivelyLocked(hit) || (e.shiftKey && !selectedLayerIds.includes(hit.id))) {
      clearLongPress();
      if (e.shiftKey && hit && !isLayerEffectivelyLocked(hit)) {
        toggleLayerSelection(hit.id);
        return;
      }
      if (!e.shiftKey) setSelectedLayerIds([]);
      setMarquee({ startX: clickX, startY: clickY, curX: clickX, curY: clickY });
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    // Alt + Arrastar -> Duplica camada(s) selecionada(s) instantaneamente
    if (e.altKey) {
      clearLongPress();
      gestureStartSlidesRef.current = slides;
      gestureMutatedRef.current = true;
      const idsToDup = selectedLayerIds.includes(hit.id) ? selectedLayerIds : [hit.id];
      const newIds = duplicateLayersBatch(idsToDup, { offsetX: 0, offsetY: 0, skipHistory: true });
      const groupOrigins = new Map<string, { x: number; y: number }>();
      for (const id of newIds) {
        const orig = activeSlide.layers.find((l) => idsToDup.includes(l.id));
        if (orig) groupOrigins.set(id, { x: hit.x, y: hit.y });
      }
      // Usa coordenadas originais dos alvos clonados
      const originMap = new Map<string, { x: number; y: number }>();
      idsToDup.forEach((origId, idx) => {
        const origLayer = activeSlide.layers.find((l) => l.id === origId);
        const cloneId = newIds[idx];
        if (origLayer && cloneId) originMap.set(cloneId, { x: origLayer.x, y: origLayer.y });
      });

      setIsDraggingBody(true);
      dragStartRef.current = {
        startX: clickX,
        startY: clickY,
        origX: hit.x,
        origY: hit.y,
        origW: hit.width,
        origH: hit.height,
        rotation: hit.rotation || 0,
        aspectRatio: hit.width / Math.max(0.001, hit.height),
        groupOrigins: originMap,
      };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    // Seleção simples, grupo isGroup, ou preservação de grupo já selecionado
    let activeSelection = selectedLayerIds;
    if (!selectedLayerIds.includes(hit.id)) {
      if (hit.folderId && folderMaps.groups.has(hit.folderId)) {
        const groupIds = activeSlide.layers
          .filter((l) => l.folderId === hit.folderId && isLayerEffectivelyVisible(l) && !isLayerEffectivelyLocked(l))
          .map((l) => l.id);
        activeSelection = groupIds.length > 0 ? groupIds : [hit.id];
        setSelectedLayerIds(activeSelection);
      } else {
        activeSelection = [hit.id];
        setSelectedLayerId(hit.id);
      }
    }

    clearLongPress();
    longPressTimerRef.current = setTimeout(() => {
      setContextMenu({ isOpen: true, x: e.clientX, y: e.clientY, layerId: hit.id, targetKind: 'layer' });
    }, 450);

    gestureStartSlidesRef.current = slides;
    gestureMutatedRef.current = false;
    setIsDraggingBody(true);

    const groupOrigins = new Map<string, { x: number; y: number }>();
    for (const id of activeSelection) {
      const l = activeSlide.layers.find((item) => item.id === id);
      if (l && !l.locked) groupOrigins.set(id, { x: l.x, y: l.y });
    }

    dragStartRef.current = {
      startX: clickX,
      startY: clickY,
      origX: hit.x,
      origY: hit.y,
      origW: hit.width,
      origH: hit.height,
      rotation: hit.rotation || 0,
      aspectRatio: hit.width / Math.max(0.001, hit.height),
      groupOrigins,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleHandlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    handle: ResizeHandleType
  ) => {
    if (isHandTool) return;
    e.stopPropagation();
    clearLongPress();
    const targetLayer = activeSlide.layers.find((l) => l.id === selectedLayerId);
    if (!targetLayer || isLayerEffectivelyLocked(targetLayer)) return;

    const norm = toNormalizedCoords(e.clientX, e.clientY);
    if (!norm) return;

    gestureStartSlidesRef.current = slides;
    gestureMutatedRef.current = false;
    setResizingHandle(handle);
    dragStartRef.current = {
      startX: norm.x,
      startY: norm.y,
      origX: targetLayer.x,
      origY: targetLayer.y,
      origW: targetLayer.width,
      origH: targetLayer.height,
      origFontSize: targetLayer.type === 'text' ? targetLayer.fontSize : undefined,
      rotation: targetLayer.rotation || 0,
      aspectRatio: targetLayer.width / Math.max(0.001, targetLayer.height),
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleRotationPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (isHandTool) return;
    e.stopPropagation();
    clearLongPress();
    const targetLayer = activeSlide.layers.find((l) => l.id === selectedLayerId);
    if (!targetLayer || targetLayer.locked) return;

    gestureStartSlidesRef.current = slides;
    gestureMutatedRef.current = false;
    setIsRotating(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleCropHandlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    handle: ResizeHandleType,
    cropLayer: StudioImageLayer
  ) => {
    if (isHandTool || !cropLayer.cropRect?.active) return;
    e.stopPropagation();
    clearLongPress();
    const norm = toNormalizedCoords(e.clientX, e.clientY);
    if (!norm) return;
    const fullBox = computeFullImageBoxFromCrop(cropLayer);
    setCropDragHandle(handle);
    cropDragStartRef.current = {
      startX: norm.x,
      startY: norm.y,
      fullBox,
      origCrop: {
        x: cropLayer.cropRect.x,
        y: cropLayer.cropRect.y,
        width: cropLayer.cropRect.width,
        height: cropLayer.cropRect.height,
      },
      rotation: cropLayer.rotation || 0,
      aspect: cropLayer.cropRect.aspect || 'free',
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // Pointer Move
  // ─────────────────────────────────────────────────────────────────────────────
  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { clientX: e.clientX, clientY: e.clientY });
    }

    // Pinça / Rotação com 2 dedos
    if (activePointersRef.current.size === 2 && pinchStateRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const [p1, p2] = pts;
      const dist = Math.max(10, Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY));
      const angle = Math.atan2(p2.clientY - p1.clientY, p2.clientX - p1.clientX);
      const st = pinchStateRef.current;

      if (st.targetLayerId) {
        const scale = Math.max(0.25, Math.min(3.5, dist / st.initDist));
        const nextW = Math.max(0.04, Math.min(1.5, st.origW * scale));
        const nextH = Math.max(0.04, Math.min(1.5, st.origH * scale));
        const deltaDeg = ((angle - st.initAngle) * 180) / Math.PI;
        let nextRot = Math.round(st.origRotation + deltaDeg);
        while (nextRot > 180) nextRot -= 360;
        while (nextRot <= -180) nextRot += 360;

        gestureMutatedRef.current = true;
        updateLayer(st.targetLayerId, {
          width: nextW,
          height: nextH,
          x: st.origCx - nextW / 2,
          y: st.origCy - nextH / 2,
          rotation: nextRot,
        });
      } else {
        const nextZoom = Math.max(0.5, Math.min(2.5, Number((st.origZoom * (dist / st.initDist)).toFixed(2))));
        setViewportZoom(nextZoom);
      }
      return;
    }

    if (isHandTool && isPanningViewport && panStartRef.current) {
      const dx = e.clientX - panStartRef.current.clientX;
      const dy = e.clientY - panStartRef.current.clientY;
      setViewportPan({
        x: Math.max(-450, Math.min(450, panStartRef.current.origPanX + dx)),
        y: Math.max(-450, Math.min(450, panStartRef.current.origPanY + dy)),
      });
      return;
    }

    const norm = toNormalizedCoords(e.clientX, e.clientY);
    if (!norm) return;
    const { x: curX, y: curY, rect } = norm;

    // Preview flutuante do Conta-gotas (S2)
    if (isEyedropperActive) {
      const canvas = canvasRef.current;
      let hex = '#FFFFFF';
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          try {
            const px = Math.max(0, Math.min(dims.width - 1, Math.round(curX * dims.width)));
            const py = Math.max(0, Math.min(dims.height - 1, Math.round(curY * dims.height)));
            const data = ctx.getImageData(px, py, 1, 1).data;
            hex = `#${[data[0], data[1], data[2]].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
          } catch {
            // Canvas taint fallback seguro
          }
        }
      }
      setEyedropperPreview({ x: curX, y: curY, hex });
      return;
    }

    // Pintura 60fps no Overlay Canvas (sem re-renderizar o slide inteiro)
    if (isBrushMode && isPaintingStrokeRef.current) {
      activeStrokePointsRef.current.push({ x: curX, y: curY });
      const ov = brushOverlayRef.current;
      if (ov) {
        const oCtx = ov.getContext('2d');
        if (oCtx) {
          oCtx.clearRect(0, 0, ov.width, ov.height);
          drawSingleBrushStroke(
            oCtx,
            {
              id: 'preview',
              brush: activeBrush === 'eraser' ? 'pen' : activeBrush,
              color: activeBrush === 'eraser' ? 'rgba(255, 80, 80, 0.55)' : brushColor,
              size: brushSize,
              opacity: activeBrush === 'eraser' ? 0.65 : brushOpacity / 100,
              points: activeStrokePointsRef.current,
              seed: activeStrokeSeedRef.current,
            },
            ov.width,
            ov.height,
            ov.width / Math.max(1, dims.width)
          );
        }
      }
      return;
    }

    // Caixa de Seleção (Marquee)
    if (marquee) {
      const nextBox = { ...marquee, curX, curY };
      setMarquee(nextBox);
      const boxRect = {
        minX: Math.min(nextBox.startX, nextBox.curX),
        maxX: Math.max(nextBox.startX, nextBox.curX),
        minY: Math.min(nextBox.startY, nextBox.curY),
        maxY: Math.max(nextBox.startY, nextBox.curY),
      };
      const hitIds = activeSlide.layers
        .filter((l) => isLayerEffectivelyVisible(l) && !isLayerEffectivelyLocked(l) && rectsIntersect(boxRect, getRotatedLayerAabb(l)))
        .map((l) => l.id);
      setSelectedLayerIds(hitIds);
      return;
    }

    // Escala conjunta da Multi-Seleção
    if (groupScalingCorner && groupScaleRef.current) {
      const gs = groupScaleRef.current;
      const curDist = Math.max(0.03, Math.hypot(curX - gs.anchorX, curY - gs.anchorY));
      const scale = Math.max(0.2, Math.min(4, curDist / gs.startDist));
      const patches = gs.layers.map((item) => {
        const patch: Partial<StudioLayer> = {
          x: gs.anchorX + (item.x - gs.anchorX) * scale,
          y: gs.anchorY + (item.y - gs.anchorY) * scale,
          width: Math.max(0.03, item.width * scale),
          height: Math.max(0.03, item.height * scale),
        };
        if (item.fontSize !== undefined) {
          (patch as { fontSize?: number }).fontSize = Math.max(8, Math.round(item.fontSize * scale));
        }
        return { id: item.id, patch };
      });
      gestureMutatedRef.current = true;
      updateLayersBatch(patches);
      return;
    }

    if (!selectedLayerId) return;

    if (pointerStartPosRef.current && longPressTimerRef.current) {
      const dist = Math.hypot(
        e.clientX - pointerStartPosRef.current.clientX,
        e.clientY - pointerStartPosRef.current.clientY
      );
      if (dist > 8) clearLongPress();
    }

    // 0. Arraste das 4 bordas / cantos do Corte (Crop)
    if (cropDragHandle && cropDragStartRef.current) {
      const cropLayer = activeSlide.layers.find(
        (l): l is StudioImageLayer => l.type === 'image' && Boolean(l.cropRect?.active)
      );
      if (!cropLayer?.cropRect) return;
      const st = cropDragStartRef.current;
      const rad = -(st.rotation * Math.PI) / 180;
      const dxS = curX - st.startX;
      const dyS = curY - st.startY;
      const localDx = (dxS * Math.cos(rad) - dyS * Math.sin(rad)) / Math.max(0.05, st.fullBox.width);
      const localDy = (dxS * Math.sin(rad) + dyS * Math.cos(rad)) / Math.max(0.05, st.fullBox.height);

      const MIN_CROP = 0.05;
      let left = st.origCrop.x;
      let top = st.origCrop.y;
      let right = st.origCrop.x + st.origCrop.width;
      let bottom = st.origCrop.y + st.origCrop.height;

      if (cropDragHandle.includes('w')) {
        left = Math.max(0, Math.min(right - MIN_CROP, st.origCrop.x + localDx));
      }
      if (cropDragHandle.includes('e')) {
        right = Math.min(1, Math.max(left + MIN_CROP, st.origCrop.x + st.origCrop.width + localDx));
      }
      if (cropDragHandle.includes('n')) {
        top = Math.max(0, Math.min(bottom - MIN_CROP, st.origCrop.y + localDy));
      }
      if (cropDragHandle.includes('s')) {
        bottom = Math.min(1, Math.max(top + MIN_CROP, st.origCrop.y + st.origCrop.height + localDy));
      }

      updateLayer(cropLayer.id, {
        cropRect: {
          ...cropLayer.cropRect,
          x: Number(left.toFixed(4)),
          y: Number(top.toFixed(4)),
          width: Number((right - left).toFixed(4)),
          height: Number((bottom - top).toFixed(4)),
        },
      });
      return;
    }

    const curLayer = activeSlide.layers.find((l) => l.id === selectedLayerId);
    if (!curLayer || isLayerEffectivelyLocked(curLayer)) return;

    // 1. Rotação Contínua (Shift trava em incrementos de 15°)
    if (isRotating) {
      const centerX = rect.left + (curLayer.x + curLayer.width / 2) * rect.width;
      const centerY = rect.top + (curLayer.y + curLayer.height / 2) * rect.height;
      const angleRad = Math.atan2(e.clientY - centerY, e.clientX - centerX);
      let angleDeg = Math.round((angleRad * 180) / Math.PI - 90);
      while (angleDeg > 180) angleDeg -= 360;
      while (angleDeg <= -180) angleDeg += 360;

      if (e.shiftKey) {
        angleDeg = Math.round(angleDeg / 15) * 15;
        if (angleDeg <= -180) angleDeg = 180;
      } else if (snapEnabled && !e.ctrlKey && !e.metaKey) {
        for (const snapAngle of [-180, -90, 0, 90, 180]) {
          if (Math.abs(angleDeg - snapAngle) <= 4) {
            angleDeg = snapAngle === -180 ? 180 : snapAngle;
            break;
          }
        }
      }
      gestureMutatedRef.current = true;
      updateLayer(selectedLayerId, { rotation: angleDeg });
      return;
    }

    // 2. Redimensionamento pelas 8 Bolinhas (Shift mantém proporção, Alt redimensiona do centro)
    if (resizingHandle && dragStartRef.current) {
      const result = computeRotatedResize({
        handle: resizingHandle,
        deltaScreenX: curX - dragStartRef.current.startX,
        deltaScreenY: curY - dragStartRef.current.startY,
        origX: dragStartRef.current.origX,
        origY: dragStartRef.current.origY,
        origW: dragStartRef.current.origW,
        origH: dragStartRef.current.origH,
        rotation: dragStartRef.current.rotation,
        layerAspect: dragStartRef.current.aspectRatio,
        freeAspect: !e.shiftKey,
        fromCenter: e.altKey,
      });
      gestureMutatedRef.current = true;
      const isCorner = resizingHandle === 'nw' || resizingHandle === 'ne' || resizingHandle === 'se' || resizingHandle === 'sw';
      if (isCorner && curLayer.type === 'text' && dragStartRef.current.origFontSize && dragStartRef.current.origW > 0) {
        const scaledFont = Math.max(8, Math.round(dragStartRef.current.origFontSize * (result.width / dragStartRef.current.origW)));
        updateLayer(selectedLayerId, { ...result, fontSize: scaledFont } as Partial<StudioLayer>);
      } else {
        updateLayer(selectedLayerId, result);
      }
      return;
    }

    // 3. Arraste (Shift trava eixo X/Y; Ctrl/Cmd desativa Snap temporariamente)
    if (isDraggingBody && dragStartRef.current) {
      let dx = curX - dragStartRef.current.startX;
      let dy = curY - dragStartRef.current.startY;
      if (e.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      const origins = dragStartRef.current.groupOrigins;

      if (origins && origins.size > 1) {
        const patches: { id: string; patch: Partial<StudioLayer> }[] = [];
        origins.forEach((orig, id) => {
          patches.push({
            id,
            patch: {
              x: Math.max(-0.2, Math.min(1.2, orig.x + dx)),
              y: Math.max(-0.2, Math.min(1.2, orig.y + dy)),
            },
          });
        });
        gestureMutatedRef.current = true;
        updateLayersBatch(patches);
        return;
      }

      let nextX = dragStartRef.current.origX + dx;
      let nextY = dragStartRef.current.origY + dy;
      const guides: { x?: number; y?: number } = {};
      let nextSpacing: SmartSpacingGuide[] = [];
      const effectiveSnap = snapEnabled && !e.ctrlKey && !e.metaKey;

      if (effectiveSnap) {
        const w = dragStartRef.current.origW;
        const h = dragStartRef.current.origH;
        const threshX = Math.min(0.014, Math.max(0.004, 7 / Math.max(1, rect.width)));
        const threshY = Math.min(0.014, Math.max(0.004, 7 / Math.max(1, rect.height)));

        // Safe Area em todos os formatos (9:16 Stories/Reels e 1:1, 4:5, 16:9 Feed)
        const safeX = aspectRatio === '9:16' ? [0.05, 0.95] : [0.06, 0.94];
        const safeY = aspectRatio === '9:16' ? [0.15, 0.8] : [0.06, 0.94];
        const xTargets: number[] = [0, 0.5, 1, ...safeX];
        const yTargets: number[] = [0, 0.5, 1, ...safeY];

        const others = activeSlide.layers.filter((o) => o.id !== selectedLayerId && isLayerEffectivelyVisible(o));
        for (const other of others) {
          xTargets.push(other.x, other.x + other.width / 2, other.x + other.width);
          yTargets.push(other.y, other.y + other.height / 2, other.y + other.height);
        }

        let bestDx = threshX;
        let snappedX = nextX;
        let guideX: number | undefined;
        for (const target of xTargets) {
          for (const c of [
            { dist: Math.abs(nextX - target), val: target },
            { dist: Math.abs(nextX + w / 2 - target), val: target - w / 2 },
            { dist: Math.abs(nextX + w - target), val: target - w },
          ]) {
            if (c.dist < bestDx) {
              bestDx = c.dist;
              snappedX = c.val;
              guideX = target;
            }
          }
        }

        let bestDy = threshY;
        let snappedY = nextY;
        let guideY: number | undefined;
        for (const target of yTargets) {
          for (const c of [
            { dist: Math.abs(nextY - target), val: target },
            { dist: Math.abs(nextY + h / 2 - target), val: target - h / 2 },
            { dist: Math.abs(nextY + h - target), val: target - h },
          ]) {
            if (c.dist < bestDy) {
              bestDy = c.dist;
              snappedY = c.val;
              guideY = target;
            }
          }
        }

        // Smart Spacing igual em px na escala canônica (teto 1440px)
        const canonicalW = dims.width;
        const canonicalH = dims.height;
        const spacing = computeSmartSpacing({
          movingRect: { x: snappedX, y: snappedY, width: w, height: h },
          others,
          canonicalW,
          canonicalH,
        });
        if (spacing.snapX !== undefined) {
          snappedX = spacing.snapX;
          guideX = undefined;
        }
        if (spacing.snapY !== undefined) {
          snappedY = spacing.snapY;
          guideY = undefined;
        }
        nextSpacing = spacing.guides;

        nextX = snappedX;
        nextY = snappedY;
        if (guideX !== undefined) guides.x = guideX;
        if (guideY !== undefined) guides.y = guideY;
      }

      gestureMutatedRef.current = true;
      setSnapGuides(guides);
      setSpacingGuides(nextSpacing);
      updateLayer(selectedLayerId, {
        x: Math.max(-0.2, Math.min(1.2, nextX)),
        y: Math.max(-0.2, Math.min(1.2, nextY)),
      });
    }
  };

  // ─────────────────────────────────────────────────────────────────────────────
  // Pointer Up / Cancel (Transição 2 -> 1 dedo sem salto + Commit Undo)
  // ─────────────────────────────────────────────────────────────────────────────
  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);

    // Transição 2 -> 1 dedo: reseta âncora para o dedo restante sem salto
    if (activePointersRef.current.size === 1 && pinchStateRef.current) {
      pinchStateRef.current = null;
      const [rem] = Array.from(activePointersRef.current.values());
      if (isHandTool && rem) {
        setIsPanningViewport(true);
        panStartRef.current = {
          clientX: rem.clientX,
          clientY: rem.clientY,
          origPanX: viewportPan.x,
          origPanY: viewportPan.y,
        };
      } else if (rem && selectedLayerId) {
        const norm = toNormalizedCoords(rem.clientX, rem.clientY);
        const cur = activeSlide.layers.find((l) => l.id === selectedLayerId);
        if (norm && cur && !cur.locked) {
          setIsDraggingBody(true);
          dragStartRef.current = {
            startX: norm.x,
            startY: norm.y,
            origX: cur.x,
            origY: cur.y,
            origW: cur.width,
            origH: cur.height,
            rotation: cur.rotation || 0,
            aspectRatio: cur.width / Math.max(0.001, cur.height),
          };
        }
      }
      return;
    }

    if (activePointersRef.current.size === 0) {
      pinchStateRef.current = null;
    }

    if (isPaintingStrokeRef.current) {
      isPaintingStrokeRef.current = false;
      const rawPts = activeStrokePointsRef.current;
      activeStrokePointsRef.current = [];
      const ov = brushOverlayRef.current;
      if (ov) ov.getContext('2d')?.clearRect(0, 0, ov.width, ov.height);

      if (rawPts.length > 0) {
        const targetDrawing =
          (selectedLayerId
            ? activeSlide.layers.find((l) => l.id === selectedLayerId && l.type === 'drawing' && isLayerEffectivelyVisible(l) && !isLayerEffectivelyLocked(l))
            : null) ||
          [...activeSlide.layers].reverse().find((l) => l.type === 'drawing' && isLayerEffectivelyVisible(l) && !isLayerEffectivelyLocked(l));

        // Micro-blindagem 5C #3: borracha nunca cria camada de desenho vazia
        if (activeBrush === 'eraser' && !targetDrawing) {
          return;
        }

        const simplified = simplifyStrokePoints(rawPts, CANONICAL_RDP_EPSILON);
        // Micro-blindagem 5C #2: aplica transformada inversa em camadas movidas/rotacionadas/redimensionadas
        const mappedPts = targetDrawing
          ? simplified.map((p) => stagePointToDrawingLayerLocal(p.x, p.y, targetDrawing))
          : simplified;

        appendBrushStroke(
          {
            id: `stroke-${Date.now()}`,
            brush: activeBrush,
            color: brushColor,
            size: brushSize,
            opacity: brushOpacity / 100,
            points: mappedPts,
            seed: activeStrokeSeedRef.current,
          },
          targetDrawing?.id
        );
      }
      return;
    }

    clearLongPress();
    if (gestureMutatedRef.current && gestureStartSlidesRef.current) {
      commitHistorySnapshot(gestureStartSlidesRef.current);
    }
    gestureStartSlidesRef.current = null;
    gestureMutatedRef.current = false;
    setIsPanningViewport(false);
    panStartRef.current = null;
    setIsDraggingBody(false);
    setResizingHandle(null);
    setGroupScalingCorner(null);
    groupScaleRef.current = null;
    setIsRotating(false);
    setCropDragHandle(null);
    cropDragStartRef.current = null;
    setMarquee(null);
    dragStartRef.current = null;
    pointerStartPosRef.current = null;
    setSnapGuides({});
    setSpacingGuides([]);
  };

  // Micro-blindagem 5C #3: pointercancel limpa traço e ponteiros sem comitar desenho parcial
  const handleStagePointerCancel = (e: React.PointerEvent) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size === 0) pinchStateRef.current = null;
    if (isPaintingStrokeRef.current) {
      isPaintingStrokeRef.current = false;
      activeStrokePointsRef.current = [];
      const ov = brushOverlayRef.current;
      if (ov) ov.getContext('2d')?.clearRect(0, 0, ov.width, ov.height);
    }
    clearLongPress();
    gestureStartSlidesRef.current = null;
    gestureMutatedRef.current = false;
    setIsPanningViewport(false);
    panStartRef.current = null;
    setIsDraggingBody(false);
    setResizingHandle(null);
    setGroupScalingCorner(null);
    groupScaleRef.current = null;
    setIsRotating(false);
    setCropDragHandle(null);
    cropDragStartRef.current = null;
    setMarquee(null);
    dragStartRef.current = null;
    pointerStartPosRef.current = null;
    setSnapGuides({});
    setSpacingGuides([]);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    clearLongPress();
    const norm = toNormalizedCoords(e.clientX, e.clientY);
    if (!norm) return;
    const hit = [...activeSlide.layers]
      .reverse()
      .find((l) => isLayerEffectivelyVisible(l) && isPointInRotatedLayer(norm.x, norm.y, l));
    if (hit) {
      if (!selectedLayerIds.includes(hit.id)) {
        setSelectedLayerId(hit.id);
      }
      setContextMenu({ isOpen: true, x: e.clientX, y: e.clientY, layerId: hit.id, targetKind: 'layer' });
    } else {
      setContextMenu({ isOpen: true, x: e.clientX, y: e.clientY, layerId: null, targetKind: 'slide-bg' });
    }
  };

  const selectedLayer = selectedLayerIds.length === 1
    ? activeSlide.layers.find((l) => l.id === selectedLayerIds[0]) || null
    : null;

  const multiGroupBox = useMemo(() => {
    if (selectedLayerIds.length <= 1) return null;
    const items = activeSlide.layers.filter((l) => selectedLayerIds.includes(l.id) && isLayerEffectivelyVisible(l));
    if (items.length <= 1) return null;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const item of items) {
      const aabb = getRotatedLayerAabb(item);
      if (aabb.minX < minX) minX = aabb.minX;
      if (aabb.maxX > maxX) maxX = aabb.maxX;
      if (aabb.minY < minY) minY = aabb.minY;
      if (aabb.maxY > maxY) maxY = aabb.maxY;
    }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }, [activeSlide.layers, selectedLayerIds]);

  useEffect(() => {
    const el = stageOuterRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!isHandTool && !e.ctrlKey && !e.metaKey && !e.altKey) return;
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      setViewportZoom((prevZoom) => {
        const nextZoom = Math.max(0.5, Math.min(2.5, Number((prevZoom + delta).toFixed(2))));
        if (nextZoom !== prevZoom && containerRef.current) {
          const rect = containerRef.current.getBoundingClientRect();
          const dxFromCenter = e.clientX - (rect.left + rect.width / 2);
          const dyFromCenter = e.clientY - (rect.top + rect.height / 2);
          const ratio = 1 - nextZoom / prevZoom;
          setViewportPan((p) => ({
            x: Math.max(-600, Math.min(600, p.x + dxFromCenter * ratio)),
            y: Math.max(-600, Math.min(600, p.y + dyFromCenter * ratio)),
          }));
        }
        return nextZoom;
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [isHandTool, setViewportZoom, setViewportPan]);

  const spiralTransform =
    goldenSpiralQuadrant === 1
      ? 'scale(-1, 1) translate(-100, 0)'
      : goldenSpiralQuadrant === 2
        ? 'scale(-1, -1) translate(-100, -100)'
        : goldenSpiralQuadrant === 3
          ? 'scale(1, -1) translate(0, -100)'
          : undefined;

  const activeTipText =
    activeOverlay === 'thirds'
      ? 'Regra dos Terços: Posicione o sujeito ou texto principal em um dos 4 nós amarelos para leitura natural.'
      : activeOverlay === 'golden_spiral'
        ? 'Espiral de Fibonacci (φ): Conduza o olhar do espectador da borda aberta até o ponto focal da espiral.'
        : activeOverlay === 'golden_grid'
          ? 'Grade Harmônica (φ ≈ 1.618): Alinhe divisões de título e imagem nas linhas áureas de 38.2% e 61.8%.'
          : activeOverlay === 'diagonals'
            ? 'Diagonais & Centro: Use os eixos diagonais para criar dinamismo e simetria radial.'
            : activeOverlay === 'safe_area'
              ? 'Safe Area: Mantenha textos e logos dentro da área tracejada para evitar cortes pela interface do Instagram.'
              : 'Dica: Ative uma grade no menu Guias para alinhar elementos com equilíbrio áureo.';

  const invScale = 1 / Math.max(0.25, viewportZoom);
  const [keyboardOffsetY, setKeyboardOffsetY] = useState(0);

  useEffect(() => {
    if (!editingTextLayerId || typeof window === 'undefined') {
      setKeyboardOffsetY(0);
      return;
    }
    const updateOffset = () => {
      const vv = window.visualViewport;
      const visibleH = vv ? vv.height : window.innerHeight;
      const keyboardH = Math.max(0, window.innerHeight - visibleH);
      if (keyboardH < 80) {
        setKeyboardOffsetY(0);
        return;
      }
      const editingLayer = activeSlide.layers.find((l) => l.id === editingTextLayerId);
      const layerBottomRatio = editingLayer ? editingLayer.y + editingLayer.height : 0.7;
      if (layerBottomRatio > 0.45) {
        setKeyboardOffsetY(-Math.min(200, Math.round(keyboardH * 0.45)));
      } else {
        setKeyboardOffsetY(0);
      }
    };
    updateOffset();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', updateOffset);
    vv?.addEventListener('scroll', updateOffset, { passive: true });
    window.addEventListener('resize', updateOffset);
    return () => {
      vv?.removeEventListener('resize', updateOffset);
      vv?.removeEventListener('scroll', updateOffset);
      window.removeEventListener('resize', updateOffset);
    };
  }, [editingTextLayerId, activeSlide.layers]);
  const selectedPxW = selectedLayer ? selectedLayer.width * stageSize.width * viewportZoom : 0;
  const selectedPxH = selectedLayer ? selectedLayer.height * stageSize.height * viewportZoom : 0;
  const showEdgeMidpoints = selectedPxW >= 64 && selectedPxH >= 64;

  const ctxLayer = contextMenu.isOpen && contextMenu.targetKind === 'layer' && contextMenu.layerId
    ? activeSlide.layers.find((l) => l.id === contextMenu.layerId) || null
    : null;
  const ctxCanColorLayer = Boolean(ctxLayer && ctxLayer.type !== 'image');
  const ctxShowQuickColor = contextMenu.isOpen && (contextMenu.targetKind === 'slide-bg' || ctxCanColorLayer);
  const ctxHasIdvTags = Boolean(ctxLayer?.type === 'text' && IDV_COLOR_TAG_TEST_RE.test(ctxLayer.text || ''));
  const ctxTargetColor = (() => {
    if (!contextMenu.isOpen) return '#ffffff';
    if (contextMenu.targetKind === 'slide-bg') return activeSlide.backgroundColor || '#07090e';
    if (!ctxLayer) return '#ffffff';
    if (ctxLayer.type === 'text' || ctxLayer.type === 'math') return ctxLayer.color || '#ffffff';
    if (ctxLayer.type === 'shape') return ctxLayer.fillColor || '#ffffff';
    if (ctxLayer.type === 'logo') return ctxLayer.tintColor || '#ffffff';
    if (ctxLayer.type === 'drawing') {
      const firstStroke = (ctxLayer as StudioDrawingLayer).strokes.find((s) => s.brush !== 'eraser');
      return firstStroke?.color || '#FFCC00';
    }
    return '#ffffff';
  })();
  const ctxQuickSwatches = useMemo(() => getOrgQuickSwatches(tokens), [tokens]);

  const multiSelectionLayers = useMemo(
    () => activeSlide.layers.filter((l) => selectedLayerIds.includes(l.id)),
    [activeSlide.layers, selectedLayerIds]
  );
  const multiSelectionMeta = useMemo(() => {
    if (multiSelectionLayers.length < 2) {
      return { fitImagePair: null, fitTextPair: null, hasGroupMember: false };
    }
    const shapes = multiSelectionLayers.filter((l): l is StudioShapeLayer => l.type === 'shape');
    const images = multiSelectionLayers.filter((l): l is StudioImageLayer => l.type === 'image');
    const texts = multiSelectionLayers.filter((l): l is StudioTextLayer => l.type === 'text');
    return {
      fitImagePair: shapes.length === 1 && images.length === 1 ? { shape: shapes[0], image: images[0] } : null,
      fitTextPair: shapes.length === 1 && texts.length === 1 ? { shape: shapes[0], text: texts[0] } : null,
      hasGroupMember: multiSelectionLayers.some((l) => Boolean(l.folderId)),
    };
  }, [multiSelectionLayers]);

  const isMultiCtx = contextMenu.isOpen && contextMenu.targetKind === 'layer' && selectedLayerIds.length >= 2;
  const ctxRadiusSupported = Boolean(
    ctxLayer?.type === 'shape' &&
      ['rectangle', 'whiteboard-card', 'board', 'callout', 'speech-bubble'].includes((ctxLayer as StudioShapeLayer).shapeType)
  );
  const ctxMaxBorderRadius = ctxLayer
    ? Math.max(16, Math.round(Math.min(ctxLayer.width * dims.width, ctxLayer.height * dims.height) / 2))
    : 120;
  const isPersonalScope = scope === 'personal' || orgSlug === 'personal';

  return (
    <div
      ref={stageOuterRef}
      className="relative flex flex-col items-center justify-center w-full h-full flex-1 min-h-0 pt-12 pb-3 px-2 sm:px-4 select-none gap-2 touch-none overflow-hidden rounded-2xl bg-app border border-border-subtle shadow-inner"
      onContextMenu={handleContextMenu}
      onTouchStart={(e) => {
        if (e.touches.length > 1) clearLongPress();
      }}
      onPointerDown={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-stage-canvas]') || target?.closest('[data-stage-ui]')) return;
        backdropPointerRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY };
      }}
      onPointerUp={(e) => {
        const bp = backdropPointerRef.current;
        if (!bp || bp.pointerId !== e.pointerId) return;
        backdropPointerRef.current = null;
        const dx = e.clientX - bp.startX;
        const dy = e.clientY - bp.startY;
        const dist = Math.hypot(dx, dy);
        if (dist < 5) {
          if (editingTextLayerId) setEditingTextLayerId(null);
          cancelCrop();
          setSelectedLayerId(null);
          setSlideMenuOpen(false);
          if (contextMenu.isOpen) setContextMenu((prev) => ({ ...prev, isOpen: false }));
          return;
        }
        const canSwipeSlide =
          viewportZoom <= 1.01 && !isDraggingBody && !isHandTool && !resizingHandle && !isRotating;
        if (canSwipeSlide && Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          const curIdx = slides.findIndex((s) => s.id === activeSlide.id);
          if (dx < 0) {
            if (curIdx >= 0 && curIdx < slides.length - 1) {
              setActiveSlideId(slides[curIdx + 1].id);
            } else if (resolvedFormat.maxSlides === null || slides.length < resolvedFormat.maxSlides) {
              addSlide();
            }
          } else if (dx > 0 && curIdx > 0) {
            setActiveSlideId(slides[curIdx - 1].id);
          }
        }
      }}
    >
      {/* Palco 1:1 com ResizeObserver (sem letterbox) */}
      <div
        ref={containerRef}
        data-stage-canvas="true"
        className={`relative shrink-0 touch-none select-none rounded-lg border border-border-subtle shadow-2xl ${
          isHandTool
            ? isPanningViewport
              ? 'cursor-grabbing'
              : 'cursor-grab'
            : isEyedropperActive || isBrushMode
              ? 'cursor-crosshair'
              : 'cursor-default'
        }`}
        style={{
          width: stageSize.width,
          height: stageSize.height,
          transform: `translate3d(${viewportPan.x}px, ${viewportPan.y + (editingTextLayerId ? keyboardOffsetY : 0)}px, 0) scale(${viewportZoom})`,
          transformOrigin: 'center center',
        }}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={handleStagePointerCancel}
        onDoubleClick={(e) => {
          if (isHandTool) return;
          const norm = toNormalizedCoords(e.clientX, e.clientY);
          if (!norm) return;
          const hit = [...activeSlide.layers].reverse().find(
            (l) => isLayerEffectivelyVisible(l) && isPointInRotatedLayer(norm.x, norm.y, l)
          );
          if (!hit) {
            resetViewport();
            return;
          }
          const isAlreadySingleSelected = selectedLayerIds.length === 1 && selectedLayerIds[0] === hit.id;
          if (hit.folderId && folderMaps.groups.has(hit.folderId) && !isAlreadySingleSelected) {
            setSelectedLayerId(hit.id);
            return;
          }
          if (hit.type === 'text' && !isLayerEffectivelyLocked(hit)) {
            setSelectedLayerId(hit.id);
            setEditingTextLayerId(hit.id);
          } else if (hit.type === 'shape' && !isLayerEffectivelyLocked(hit)) {
            const shapeHit = hit as StudioShapeLayer;
            if (shapeHit.attachedTextId) {
              const attached = activeSlide.layers.find((l) => l.id === shapeHit.attachedTextId && l.type === 'text');
              if (attached && !isLayerEffectivelyLocked(attached)) {
                setSelectedLayerId(attached.id);
                setEditingTextLayerId(attached.id);
                return;
              }
            }
            if (shapeHit.shapeType === 'whiteboard-card' || shapeHit.shapeType === 'board') {
              const newTextId = fitTextIntoShape(shapeHit.id);
              if (newTextId) setEditingTextLayerId(newTextId);
            } else if (shapeHit.frameClip) {
              setSelectedLayerId(shapeHit.id);
              setFrameAdjustShapeId(shapeHit.id);
            }
          } else if (hit.type === 'image' && !isLayerEffectivelyLocked(hit) && (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)) {
            setSelectedLayerId(hit.id);
            enterCropMode(hit.id);
          }
        }}
      >
        {/* Camada 1: Canvas + Guias internos com overflow-hidden */}
        <div
          className={`relative w-full h-full rounded-xl overflow-hidden shadow-[0_12px_36px_rgba(0,0,0,0.28)] ring-1 ${
            isHandTool ? 'ring-[#FFCC00]/50' : 'ring-black/15 dark:ring-white/15'
          }`}
        >
          <canvas
            ref={canvasRef}
            width={dims.width}
            height={dims.height}
            className="w-full h-full block bg-[#07090e]"
          />
          <canvas
            ref={brushOverlayRef}
            width={dims.width}
            height={dims.height}
            className="absolute inset-0 w-full h-full pointer-events-none z-35"
          />

          {/* S1: Divisor Interativo Antes / Depois (Split Wipe) */}
          {compareMode === 'split' && (
            <div
              role="slider"
              aria-label="Divisor Antes e Depois"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(compareSplitX * 100)}
              tabIndex={0}
              className="absolute inset-y-0 z-40 w-6 -ml-3 flex items-center justify-center cursor-ew-resize touch-none"
              style={{ left: `${compareSplitX * 100}%` }}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                setIsDraggingSplit(true);
              }}
              onPointerMove={(e) => {
                if (!isDraggingSplit) return;
                e.stopPropagation();
                const norm = toNormalizedCoords(e.clientX, e.clientY);
                if (norm) setCompareSplitX(Math.max(0.05, Math.min(0.95, norm.x)));
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                setIsDraggingSplit(false);
              }}
              onPointerCancel={(e) => {
                e.stopPropagation();
                setIsDraggingSplit(false);
              }}
            >
              <div className="h-full w-0.5 bg-[#FFCC00] shadow-[0_0_8px_rgba(0,0,0,0.8)]" />
              <div className="absolute top-3 px-2 py-0.5 rounded-full bg-black/80 border border-[#FFCC00]/60 text-[9px] font-black uppercase tracking-wider text-white whitespace-nowrap shadow-md">
                Antes | Depois
              </div>
              <div className="absolute top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-[#FFCC00] text-black flex items-center justify-center shadow-lg">
                <span className="material-symbols-outlined text-[14px]">drag_indicator</span>
              </div>
            </div>
          )}

          {/* Pílula indicadora "ORIGINAL (SEM FILTROS)" */}
          {compareMode === 'hold' && (
            <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-40 px-3 py-1 rounded-full bg-black/85 border border-[#FFCC00]/70 text-[10px] font-black uppercase tracking-wider text-[#FFCC00] shadow-xl whitespace-nowrap">
              ORIGINAL (SEM FILTROS)
            </div>
          )}

          {/* S2: Lupa flutuante do Conta-gotas */}
          {isEyedropperActive && eyedropperPreview && (
            <div
              className="pointer-events-none absolute z-50 -translate-x-1/2 -translate-y-full mb-2 flex items-center gap-1.5 rounded-full border border-white/25 bg-black/90 px-2.5 py-1 text-[10px] font-mono font-bold text-white shadow-xl"
              style={{
                left: `${Math.max(12, Math.min(88, eyedropperPreview.x * 100))}%`,
                top: `${Math.max(12, eyedropperPreview.y * 100)}%`,
              }}
            >
              <span
                className="h-3 w-3 rounded-full border border-white/40 shrink-0"
                style={{ backgroundColor: eyedropperPreview.hex }}
              />
              <span>{eyedropperPreview.hex}</span>
            </div>
          )}

          {/* Linhas Guias Magnéticas */}
          {snapGuides.x !== undefined && (
            <div
              className="absolute top-0 bottom-0 border-l border-dashed border-[#00D4FF] z-30 pointer-events-none"
              style={{ left: `${snapGuides.x * 100}%` }}
            />
          )}
          {snapGuides.y !== undefined && (
            <div
              className="absolute left-0 right-0 border-t border-dashed border-[#00D4FF] z-30 pointer-events-none"
              style={{ top: `${snapGuides.y * 100}%` }}
            />
          )}

          {/* Smart Spacing Guides (linhas duplas + pill px na escala canônica) */}
          {spacingGuides.map((sg, idx) => (
            <div key={idx} className="absolute inset-0 pointer-events-none z-30">
              {sg.segments.map((seg, sIdx) => {
                const isX = sg.axis === 'x';
                const left = Math.min(seg.x1, seg.x2) * 100;
                const top = Math.min(seg.y1, seg.y2) * 100;
                const width = isX ? Math.abs(seg.x2 - seg.x1) * 100 : 0;
                const height = isX ? 0 : Math.abs(seg.y2 - seg.y1) * 100;
                const midX = ((seg.x1 + seg.x2) / 2) * 100;
                const midY = ((seg.y1 + seg.y2) / 2) * 100;
                return (
                  <React.Fragment key={sIdx}>
                    <div
                      className="absolute bg-[#FF2E7E]"
                      style={{
                        left: `${left}%`,
                        top: `${top}%`,
                        width: isX ? `${width}%` : '1.5px',
                        height: isX ? '1.5px' : `${height}%`,
                      }}
                    />
                    <span
                      className="absolute -translate-x-1/2 -translate-y-1/2 px-1 py-0.5 rounded bg-[#FF2E7E] text-white font-mono text-[9px] font-bold shadow"
                      style={{ left: `${midX}%`, top: `${midY}%` }}
                    >
                      {sg.pxLabel}px
                    </span>
                  </React.Fragment>
                );
              })}
            </div>
          ))}

          {/* Safe Zones */}
          {(aspectRatio === '9:16' || activeOverlay === 'safe_area') && (
            <div
              className={`absolute border border-dashed pointer-events-none z-20 ${
                activeOverlay === 'safe_area' ? 'border-emerald-400/75' : 'border-red-500/25'
              }`}
              style={
                aspectRatio === '9:16'
                  ? { left: '5%', right: '5%', top: '15%', bottom: '20%' }
                  : { left: '6%', right: '6%', top: '6%', bottom: '6%' }
              }
            >
              <span
                className={`text-[8px] font-mono font-bold px-1 py-0.5 rounded absolute top-1 left-1 ${
                  activeOverlay === 'safe_area'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-red-400/50'
                }`}
              >
                {aspectRatio === '9:16' ? 'Safe Area Stories / Reels' : 'Safe Area Feed'}
              </span>
            </div>
          )}

          {/* Regra dos Terços */}
          {activeOverlay === 'thirds' && (
            <div className="absolute inset-0 pointer-events-none z-20">
              <div className="absolute top-0 bottom-0 left-1/3 border-r border-dashed border-amber-300/60" />
              <div className="absolute top-0 bottom-0 left-2/3 border-r border-dashed border-amber-300/60" />
              <div className="absolute left-0 right-0 top-1/3 border-b border-dashed border-amber-300/60" />
              <div className="absolute left-0 right-0 top-2/3 border-b border-dashed border-amber-300/60" />
              {[
                { x: '33.333%', y: '33.333%' },
                { x: '66.666%', y: '33.333%' },
                { x: '33.333%', y: '66.666%' },
                { x: '66.666%', y: '66.666%' },
              ].map((node, i) => (
                <div
                  key={i}
                  className="absolute w-3 h-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#FFCC00] bg-[#FFCC00]/30 shadow-[0_0_8px_rgba(255,204,0,0.8)]"
                  style={{ left: node.x, top: node.y }}
                />
              ))}
            </div>
          )}

          {/* Diagonais */}
          {activeOverlay === 'diagonals' && (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none z-20">
              <line x1="0" y1="0" x2="100" y2="100" stroke="#FFCC00" strokeOpacity="0.55" strokeWidth="0.45" strokeDasharray="2 1.5" />
              <line x1="100" y1="0" x2="0" y2="100" stroke="#FFCC00" strokeOpacity="0.55" strokeWidth="0.45" strokeDasharray="2 1.5" />
              <line x1="50" y1="0" x2="50" y2="100" stroke="#00D4FF" strokeOpacity="0.4" strokeWidth="0.35" strokeDasharray="1.5 1.5" />
              <line x1="0" y1="50" x2="100" y2="50" stroke="#00D4FF" strokeOpacity="0.4" strokeWidth="0.35" strokeDasharray="1.5 1.5" />
              <circle cx="50" cy="50" r="2.2" fill="none" stroke="#FFCC00" strokeWidth="0.6" />
            </svg>
          )}

          {/* Grade Harmônica */}
          {activeOverlay === 'golden_grid' && (
            <div className="absolute inset-0 pointer-events-none z-20">
              <div className="absolute top-0 bottom-0 left-[38.1966%] border-r border-[#FFCC00]/65" />
              <div className="absolute top-0 bottom-0 left-[61.8034%] border-r border-[#FFCC00]/65" />
              <div className="absolute left-0 right-0 top-[38.1966%] border-b border-[#FFCC00]/65" />
              <div className="absolute left-0 right-0 top-[61.8034%] border-b border-[#FFCC00]/65" />
            </div>
          )}

          {/* Espiral Áurea */}
          {activeOverlay === 'golden_spiral' && (
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none z-20">
              <g transform={spiralTransform}>
                <path
                  d="M 0 100 A 61.803 100 0 0 1 61.803 0 A 38.197 61.803 0 0 1 100 61.803 A 23.607 38.197 0 0 1 76.393 100 A 14.590 23.607 0 0 1 61.803 76.393 A 9.017 14.590 0 0 1 70.820 61.803 A 5.573 9.017 0 0 1 76.393 70.820"
                  fill="none"
                  stroke="#FFCC00"
                  strokeWidth="0.9"
                  strokeLinecap="round"
                />
                <circle cx="72.4" cy="72.4" r="1.8" fill="#FFCC00" />
              </g>
            </svg>
          )}

          {/* Guias de Sangria & Dobra Trifold (exclusivamente visuais — nunca desenhadas no canvas/export) */}
          {resolvedFormat.bleedMm > 0 && (
            <div
              aria-hidden="true"
              className="absolute pointer-events-none z-25 border border-dashed border-rose-400/75"
              style={{
                left: `${resolvedFormat.bleedRatioX * 100}%`,
                right: `${resolvedFormat.bleedRatioX * 100}%`,
                top: `${resolvedFormat.bleedRatioY * 100}%`,
                bottom: `${resolvedFormat.bleedRatioY * 100}%`,
              }}
            >
              <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/70 text-[8px] font-mono font-bold text-rose-300">
                Sangria {resolvedFormat.bleedMm}mm (oculta ao exportar)
              </span>
            </div>
          )}

          {resolvedFormat.trifoldEnabled && (
            <div aria-hidden="true" className="absolute inset-0 pointer-events-none z-25">
              <div className="absolute top-0 bottom-0 left-1/3 border-l-2 border-dashed border-cyan-400/80">
                <span className="absolute top-1.5 left-1 px-1 py-0.5 rounded bg-black/75 text-[8px] font-mono font-bold text-cyan-300">
                  Dobra 1 (33%)
                </span>
              </div>
              <div className="absolute top-0 bottom-0 left-2/3 border-l-2 border-dashed border-cyan-400/80">
                <span className="absolute top-1.5 left-1 px-1 py-0.5 rounded bg-black/75 text-[8px] font-mono font-bold text-cyan-300">
                  Dobra 2 (66%)
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Camada 2: Overlay Interativo (overflow-visible para nunca cortar alças nas bordas) */}
        <div className="absolute inset-0 overflow-visible pointer-events-none z-40">
          {/* Caixa de Seleção Marquee */}
          {marquee && (
            <div
              className="absolute border border-[#00D4FF] bg-[#00D4FF]/15 rounded-xs pointer-events-none"
              style={{
                left: `${Math.min(marquee.startX, marquee.curX) * 100}%`,
                top: `${Math.min(marquee.startY, marquee.curY) * 100}%`,
                width: `${Math.abs(marquee.curX - marquee.startX) * 100}%`,
                height: `${Math.abs(marquee.curY - marquee.startY) * 100}%`,
              }}
            />
          )}

          {/* Bounding Box de Multi-Seleção + Barra Rápida (Alinhar, Duplicar, Deletar) + Escala Conjunta */}
          {!isHandTool && multiGroupBox && (
            <div
              className="absolute ring-2 ring-[#00D4FF] rounded-xs pointer-events-none"
              style={{
                left: `${multiGroupBox.x * 100}%`,
                top: `${multiGroupBox.y * 100}%`,
                width: `${multiGroupBox.width * 100}%`,
                height: `${multiGroupBox.height * 100}%`,
              }}
            >
              <div
                className="absolute -top-9 left-0 flex items-center gap-0.5 bg-black/90 text-white px-2 py-1 rounded-lg border border-white/20 shadow-xl pointer-events-auto"
                style={{ transform: `scale(${invScale})`, transformOrigin: 'bottom left' }}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <span className="text-[10px] font-bold text-[#00D4FF] mr-1">
                  {selectedLayerIds.length}
                </span>
                {(
                  [
                    { icon: 'align_horizontal_left', title: 'Alinhar à Esquerda', fn: (l: StudioLayer) => ({ x: multiGroupBox.x, y: l.y }) },
                    { icon: 'align_horizontal_center', title: 'Centralizar Horizontal', fn: (l: StudioLayer) => ({ x: multiGroupBox.x + (multiGroupBox.width - l.width) / 2, y: l.y }) },
                    { icon: 'align_horizontal_right', title: 'Alinhar à Direita', fn: (l: StudioLayer) => ({ x: multiGroupBox.x + multiGroupBox.width - l.width, y: l.y }) },
                    { icon: 'align_vertical_top', title: 'Alinhar ao Topo', fn: (l: StudioLayer) => ({ x: l.x, y: multiGroupBox.y }) },
                    { icon: 'align_vertical_center', title: 'Centralizar Vertical', fn: (l: StudioLayer) => ({ x: l.x, y: multiGroupBox.y + (multiGroupBox.height - l.height) / 2 }) },
                    { icon: 'align_vertical_bottom', title: 'Alinhar à Base', fn: (l: StudioLayer) => ({ x: l.x, y: multiGroupBox.y + multiGroupBox.height - l.height }) },
                  ] as const
                ).map((act) => (
                  <button
                    key={act.icon}
                    type="button"
                    title={act.title}
                    onClick={() => {
                      commitHistorySnapshot(slides);
                      const patches = activeSlide.layers
                        .filter((l) => selectedLayerIds.includes(l.id) && !l.locked)
                        .map((l) => ({ id: l.id, patch: act.fn(l) }));
                      updateLayersBatch(patches);
                    }}
                    className="p-0.5 hover:text-[#00D4FF] cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[14px]">{act.icon}</span>
                  </button>
                ))}
                <span className="w-px h-3.5 bg-white/20 mx-0.5" />
                {multiSelectionMeta.fitImagePair && (
                  <button
                    type="button"
                    title="Encaixar Foto na Forma"
                    onClick={() => fitImageIntoShape(multiSelectionMeta.fitImagePair!.shape.id, multiSelectionMeta.fitImagePair!.image.id)}
                    className="px-1.5 py-0.5 rounded bg-[#FFCC00] text-black text-[10px] font-bold hover:bg-[#FFD633] cursor-pointer"
                  >
                    Encaixar
                  </button>
                )}
                {multiSelectionMeta.fitTextPair && (
                  <button
                    type="button"
                    title="Encaixar Texto na Forma"
                    onClick={() => fitTextIntoShape(multiSelectionMeta.fitTextPair!.shape.id, multiSelectionMeta.fitTextPair!.text.id)}
                    className="px-1.5 py-0.5 rounded bg-[#FFCC00] text-black text-[10px] font-bold hover:bg-[#FFD633] cursor-pointer"
                  >
                    Encaixar Texto
                  </button>
                )}
                <button
                  type="button"
                  title="Agrupar (Ctrl+G)"
                  onClick={() => groupSelectedLayers()}
                  className="p-0.5 hover:text-[#00D4FF] cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[14px]">workspaces</span>
                </button>
                <button
                  type="button"
                  title="Mesclar Seleção"
                  onClick={() => mergeSelectedLayers()}
                  className="p-0.5 hover:text-[#00FF66] cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[14px]">merge_type</span>
                </button>
                <span className="w-px h-3.5 bg-white/20 mx-0.5" />
                <button
                  type="button"
                  title="Duplicar seleção"
                  onClick={() => duplicateLayersBatch(selectedLayerIds)}
                  className="p-0.5 hover:text-[#FFCC00] cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[14px]">content_copy</span>
                </button>
                <button
                  type="button"
                  title="Deletar seleção"
                  onClick={() => removeLayersBatch(selectedLayerIds)}
                  className="p-0.5 hover:text-red-400 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[14px]">delete</span>
                </button>
              </div>

              {/* 4 Alças de Escala Proporcional Conjunta */}
              {(
                [
                  { id: 'nw' as const, left: '0%', top: '0%', ax: multiGroupBox.x + multiGroupBox.width, ay: multiGroupBox.y + multiGroupBox.height, cursor: 'cursor-nwse-resize' },
                  { id: 'ne' as const, left: '100%', top: '0%', ax: multiGroupBox.x, ay: multiGroupBox.y + multiGroupBox.height, cursor: 'cursor-nesw-resize' },
                  { id: 'sw' as const, left: '0%', top: '100%', ax: multiGroupBox.x + multiGroupBox.width, ay: multiGroupBox.y, cursor: 'cursor-nesw-resize' },
                  { id: 'se' as const, left: '100%', top: '100%', ax: multiGroupBox.x, ay: multiGroupBox.y, cursor: 'cursor-nwse-resize' },
                ]
              ).map((c) => (
                <div
                  key={c.id}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    const norm = toNormalizedCoords(e.clientX, e.clientY);
                    if (!norm) return;
                    gestureStartSlidesRef.current = slides;
                    gestureMutatedRef.current = false;
                    setGroupScalingCorner(c.id);
                    groupScaleRef.current = {
                      anchorX: c.ax,
                      anchorY: c.ay,
                      startDist: Math.max(0.03, Math.hypot(norm.x - c.ax, norm.y - c.ay)),
                      layers: activeSlide.layers
                        .filter((l) => selectedLayerIds.includes(l.id) && !l.locked)
                        .map((l) => ({
                          id: l.id,
                          x: l.x,
                          y: l.y,
                          width: l.width,
                          height: l.height,
                          fontSize: l.type === 'text' ? l.fontSize : undefined,
                        })),
                    };
                    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  }}
                  style={{ left: c.left, top: c.top, transform: `translate(-50%, -50%) scale(${invScale})` }}
                  className={`absolute w-7 h-7 flex items-center justify-center ${c.cursor} pointer-events-auto`}
                >
                  <span className="w-3 h-3 rounded-full bg-[#00D4FF] border border-black shadow-xs block" />
                </div>
              ))}
            </div>
          )}

          {/* Moldura de Corte (Crop Box) com 4 bordas pretas arrastáveis e máscara escura */}
          {!isHandTool &&
            (() => {
              const cropLayer = activeSlide.layers.find(
                (l): l is StudioImageLayer => l.type === 'image' && Boolean(l.cropRect?.active)
              );
              if (!cropLayer?.cropRect || !isLayerEffectivelyVisible(cropLayer)) return null;
              const cr = cropLayer.cropRect;
              const fullBox = computeFullImageBoxFromCrop(cropLayer);
              const imgUrl = cropLayer.resolvedUrl || cropLayer.src;
              const edgeHandles: Array<{ id: ResizeHandleType; style: React.CSSProperties; cursor: string; barClass: string }> = [
                {
                  id: 'n',
                  style: { left: '50%', top: '0%', transform: `translate(-50%, -50%) scale(${invScale})` },
                  cursor: 'cursor-ns-resize',
                  barClass: 'w-11 h-2 bg-black border border-white/90 rounded-full shadow-[0_1px_4px_rgba(0,0,0,0.85)]',
                },
                {
                  id: 's',
                  style: { left: '50%', top: '100%', transform: `translate(-50%, -50%) scale(${invScale})` },
                  cursor: 'cursor-ns-resize',
                  barClass: 'w-11 h-2 bg-black border border-white/90 rounded-full shadow-[0_1px_4px_rgba(0,0,0,0.85)]',
                },
                {
                  id: 'w',
                  style: { left: '0%', top: '50%', transform: `translate(-50%, -50%) scale(${invScale})` },
                  cursor: 'cursor-ew-resize',
                  barClass: 'w-2 h-11 bg-black border border-white/90 rounded-full shadow-[0_1px_4px_rgba(0,0,0,0.85)]',
                },
                {
                  id: 'e',
                  style: { left: '100%', top: '50%', transform: `translate(-50%, -50%) scale(${invScale})` },
                  cursor: 'cursor-ew-resize',
                  barClass: 'w-2 h-11 bg-black border border-white/90 rounded-full shadow-[0_1px_4px_rgba(0,0,0,0.85)]',
                },
              ];
              const cornerHandles: Array<{ id: ResizeHandleType; left: string; top: string; cursor: string }> = [
                { id: 'nw', left: '0%', top: '0%', cursor: 'cursor-nwse-resize' },
                { id: 'ne', left: '100%', top: '0%', cursor: 'cursor-nesw-resize' },
                { id: 'sw', left: '0%', top: '100%', cursor: 'cursor-nesw-resize' },
                { id: 'se', left: '100%', top: '100%', cursor: 'cursor-nwse-resize' },
              ];
              return (
                <div
                  className="absolute z-40 pointer-events-none"
                  style={{
                    left: `${fullBox.x * 100}%`,
                    top: `${fullBox.y * 100}%`,
                    width: `${fullBox.width * 100}%`,
                    height: `${fullBox.height * 100}%`,
                    transform: cropLayer.rotation ? `rotate(${cropLayer.rotation}deg)` : undefined,
                    transformOrigin: 'center center',
                  }}
                >
                  {/* Imagem completa de fundo durante o recorte */}
                  <img
                    src={imgUrl}
                    alt=""
                    draggable={false}
                    className={`w-full h-full pointer-events-none select-none ${
                      cropLayer.aspectFit === 'contain' ? 'object-contain' : 'object-cover'
                    }`}
                  />
                  {/* Máscara escura externa às 4 bordas do recorte */}
                  <div className="absolute left-0 top-0 right-0 bg-black/65 pointer-events-none" style={{ height: `${cr.y * 100}%` }} />
                  <div className="absolute left-0 bottom-0 right-0 bg-black/65 pointer-events-none" style={{ height: `${Math.max(0, 1 - cr.y - cr.height) * 100}%` }} />
                  <div
                    className="absolute left-0 bg-black/65 pointer-events-none"
                    style={{ top: `${cr.y * 100}%`, height: `${cr.height * 100}%`, width: `${cr.x * 100}%` }}
                  />
                  <div
                    className="absolute right-0 bg-black/65 pointer-events-none"
                    style={{
                      top: `${cr.y * 100}%`,
                      height: `${cr.height * 100}%`,
                      width: `${Math.max(0, 1 - cr.x - cr.width) * 100}%`,
                    }}
                  />

                  {/* Moldura ativa de recorte */}
                  <div
                    onPointerDown={(e) => e.stopPropagation()}
                    className="absolute ring-1 ring-white/95 shadow-[0_0_0_1px_rgba(0,0,0,0.8)] pointer-events-auto"
                    style={{
                      left: `${cr.x * 100}%`,
                      top: `${cr.y * 100}%`,
                      width: `${cr.width * 100}%`,
                      height: `${cr.height * 100}%`,
                    }}
                  >
                    {/* Grade dos terços sutil */}
                    <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none">
                      {Array.from({ length: 9 }).map((_, idx) => (
                        <div key={idx} className="border border-white/20" />
                      ))}
                    </div>

                    {/* 4 Bordas pretas sólidas com contorno claro arrastáveis */}
                    {edgeHandles.map((h) => (
                      <div
                        key={h.id}
                        onPointerDown={(e) => handleCropHandlePointerDown(e, h.id, cropLayer)}
                        style={h.style}
                        // eslint-disable-next-line react-hooks/refs
                        className={`absolute ${h.cursor} w-9 h-9 flex items-center justify-center pointer-events-auto z-50 group`}
                        title="Arrastar borda para recortar"
                      >
                        <span className={`${h.barClass} group-hover:scale-110 transition-transform block`} />
                      </div>
                    ))}

                    {/* 4 Cantos pretos com contorno claro */}
                    {cornerHandles.map((c) => (
                      <div
                        key={c.id}
                        onPointerDown={(e) => handleCropHandlePointerDown(e, c.id, cropLayer)}
                        style={{ left: c.left, top: c.top, transform: `translate(-50%, -50%) scale(${invScale})` }}
                        className={`absolute ${c.cursor} w-7 h-7 flex items-center justify-center pointer-events-auto z-50 group`}
                        title="Arrastar canto para recortar"
                      >
                        <span className="w-3.5 h-3.5 bg-black border border-white/95 rounded-xs shadow-[0_1px_4px_rgba(0,0,0,0.85)] group-hover:scale-125 transition-transform block" />
                      </div>
                    ))}

                    {/* Barra flutuante de confirmação/cancelamento */}
                    <div
                      onPointerDown={(e) => e.stopPropagation()}
                      className="absolute left-1/2 flex items-center gap-1.5 bg-black/90 border border-white/25 rounded-lg px-2 py-1 shadow-xl z-50 pointer-events-auto whitespace-nowrap"
                      style={{ top: 'calc(100% + 10px)', transform: `translateX(-50%) scale(${invScale})`, transformOrigin: 'top center' }}
                    >
                      <button
                        type="button"
                        onClick={() => applyCrop(cropLayer.id)}
                        className="px-2 py-0.5 rounded bg-[#FFCC00] text-black text-[10px] font-black cursor-pointer hover:brightness-105"
                      >
                        Aplicar (Enter)
                      </button>
                      <button
                        type="button"
                        onClick={() => cancelCrop(cropLayer.id)}
                        className="px-2 py-0.5 rounded bg-white/10 text-white text-[10px] font-bold cursor-pointer hover:bg-white/20"
                      >
                        Cancelar (Esc)
                      </button>
                      <button
                        type="button"
                        onClick={() => resetCrop(cropLayer.id)}
                        className="px-2 py-0.5 rounded bg-white/10 text-white/80 text-[10px] font-bold cursor-pointer hover:bg-white/20"
                      >
                        Resetar
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}

          {/* Bounding Box Individual: ring-2 (sem shift), 8 bolinhas exatas e escala inversa */}
          {!isHandTool && selectedLayer && isLayerEffectivelyVisible(selectedLayer) && !(selectedLayer.type === 'image' && selectedLayer.cropRect?.active) && (
            <div
              className="absolute ring-2 ring-[#FFCC00] rounded-xs pointer-events-none"
              style={{
                left: `${selectedLayer.x * 100}%`,
                top: `${selectedLayer.y * 100}%`,
                width: `${selectedLayer.width * 100}%`,
                height: `${selectedLayer.height * 100}%`,
                transform: selectedLayer.rotation ? `rotate(${selectedLayer.rotation}deg)` : undefined,
                transformOrigin: 'center center',
              }}
            >
              {/* Header da Bounding Box */}
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute left-0 flex items-center gap-1 z-50 pointer-events-auto"
                style={{ bottom: 'calc(100% + 10px)', transform: `scale(${invScale})`, transformOrigin: 'bottom left' }}
              >
                <div className="bg-[#FFCC00] text-[#121212] text-[10px] font-bold px-1.5 py-0.5 rounded-md flex items-center gap-1 shadow-sm whitespace-nowrap">
                  <span className="truncate max-w-[110px]">{selectedLayer.name}</span>
                  {selectedLayer.locked && <span className="material-symbols-outlined text-[11px]">lock</span>}
                </div>
                {!isLayerEffectivelyLocked(selectedLayer) && (
                  <div className="flex items-center gap-0.5 bg-black/85 rounded-md p-0.5 border border-white/20 shadow-sm">
                    {selectedLayer.type === 'text' && editingTextLayerId !== selectedLayer.id && (
                      <button
                        type="button"
                        title="Editar Texto no Canvas"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingTextLayerId(selectedLayer.id);
                        }}
                        className="px-1.5 h-5 rounded bg-[#FFCC00] text-black flex items-center gap-1 cursor-pointer transition-colors text-[10px] font-black"
                      >
                        <span className="material-symbols-outlined text-[13px]">edit</span>
                        <span>Editar</span>
                      </button>
                    )}
                    {selectedLayer.type === 'image' && (
                      <button
                        type="button"
                        title="Recortar Imagem (C)"
                        onClick={(e) => {
                          e.stopPropagation();
                          enterCropMode(selectedLayer.id);
                        }}
                        className="px-1.5 h-5 rounded text-white hover:text-[#FFCC00] flex items-center gap-1 cursor-pointer transition-colors text-[10px] font-bold"
                      >
                        <span className="material-symbols-outlined text-[13px]">crop</span>
                        <span>Recortar</span>
                      </button>
                    )}
                    <button
                      type="button"
                      title="Duplicar Camada (Ctrl+D)"
                      onClick={(e) => {
                        e.stopPropagation();
                        duplicateLayer(selectedLayer.id);
                      }}
                      className="px-1.5 h-5 rounded text-white hover:text-[#FFCC00] flex items-center gap-1 cursor-pointer transition-colors text-[10px] font-bold"
                    >
                      <span className="material-symbols-outlined text-[13px]">content_copy</span>
                      <span>Duplicar</span>
                    </button>
                    <button
                      type="button"
                      title="Deletar Camada (Del)"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeLayer(selectedLayer.id);
                      }}
                      className="w-5 h-5 rounded text-white hover:text-red-400 flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <span className="material-symbols-outlined text-[13px]">delete</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Haste de Rotação na borda inferior (evita colisão com texto e header superior) */}
              {!selectedLayer.locked && (
                <div
                  onPointerDown={(e) => e.stopPropagation()}
                  className="absolute left-1/2 flex flex-col items-center pointer-events-auto z-50"
                  style={{ top: 'calc(100% + 10px)', transform: `translateX(-50%) scale(${invScale})`, transformOrigin: 'top center' }}
                >
                  <div className="w-0.5 h-3 bg-[#FFCC00]" />
                  <button
                    type="button"
                    onPointerDown={handleRotationPointerDown}
                    className="w-5 h-5 bg-[#FFCC00] text-black rounded-full border border-black shadow hover:scale-110 transition-transform cursor-grab active:cursor-grabbing flex items-center justify-center"
                    title="Arrastar para girar"
                  >
                    <span className="material-symbols-outlined text-[13px] font-bold">rotate_right</span>
                  </button>
                </div>
              )}

              {/* 8 Bolinhas Exatas nos 4 vértices e 4 metades das arestas (hitbox >= 28px) */}
              {!selectedLayer.locked && (
                <>
                  {(
                    [
                      { id: 'nw' as const, left: '0%', top: '0%', cursor: 'cursor-nwse-resize', corner: true },
                      { id: 'ne' as const, left: '100%', top: '0%', cursor: 'cursor-nesw-resize', corner: true },
                      { id: 'sw' as const, left: '0%', top: '100%', cursor: 'cursor-nesw-resize', corner: true },
                      { id: 'se' as const, left: '100%', top: '100%', cursor: 'cursor-nwse-resize', corner: true },
                      { id: 'n' as const, left: '50%', top: '0%', cursor: 'cursor-ns-resize', corner: false },
                      { id: 's' as const, left: '50%', top: '100%', cursor: 'cursor-ns-resize', corner: false },
                      { id: 'w' as const, left: '0%', top: '50%', cursor: 'cursor-ew-resize', corner: false },
                      { id: 'e' as const, left: '100%', top: '50%', cursor: 'cursor-ew-resize', corner: false },
                    ]
                  )
                    .filter((h) => h.corner || showEdgeMidpoints)
                    .map((h) => (
                      <div
                        key={h.id}
                        onPointerDown={(e) => handleHandlePointerDown(e, h.id)}
                        style={{ left: h.left, top: h.top, transform: `translate(-50%, -50%) scale(${invScale})` }}
                        className={`absolute ${h.cursor} w-7 h-7 flex items-center justify-center pointer-events-auto group`}
                      >
                        <span
                          className={`${
                            h.corner ? 'w-3 h-3' : 'w-2.5 h-2.5'
                          } bg-[#FFCC00] rounded-full border border-black shadow-xs group-hover:scale-125 transition-transform block`}
                        />
                      </div>
                    ))}
                </>
              )}
            </div>
          )}

          {/* Editor Inline de Texto Direto no Canvas (Fase 5A) */}
          {!isHandTool &&
            editingTextLayerId &&
            (() => {
              const editingLayer = activeSlide.layers.find(
                (l) => l.id === editingTextLayerId && l.type === 'text' && isLayerEffectivelyVisible(l) && !isLayerEffectivelyLocked(l)
              );
              if (!editingLayer || editingLayer.type !== 'text') return null;
              return (
                <StudioInlineTextEditor
                  layer={editingLayer}
                  stageWidth={stageSize.width}
                  canonicalWidth={dims.width}
                  onFinish={() => setEditingTextLayerId(null)}
                />
              );
            })()}
        </div>
      </div>

      {/* Menu Rápido Contextual (Camadas + Fundo do Slide + Cor Rápida) */}
      {contextMenu.isOpen && (
          <div
            ref={contextMenuRef}
            className="fixed z-50 w-[232px] max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-y-auto rounded-2xl bg-surface/95 border border-border-subtle p-1.5 shadow-2xl backdrop-blur-xl text-fg text-xs animate-in fade-in zoom-in-95 duration-100"
            style={{ left: clampedMenuPos.left, top: clampedMenuPos.top }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-fg-muted border-b border-border-subtle mb-1 flex items-center justify-between">
              <span className="truncate">
                {contextMenu.targetKind === 'slide-bg'
                  ? 'Fundo do Slide'
                  : isMultiCtx
                    ? `Ações • ${selectedLayerIds.length} selecionados`
                    : `Ações • ${ctxLayer?.name || 'Camada'}`}
              </span>
              <span className="material-symbols-outlined text-[13px] text-amber-500 shrink-0">flash_on</span>
            </div>

            {ctxShowQuickColor && !isMultiCtx && (
              <div className="px-2 py-1.5 mb-1 rounded-xl bg-surface-hover/50 border border-border-subtle space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted">
                    Cor Rápida
                  </span>
                  <label
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-surface border border-border-subtle text-[10px] font-bold cursor-pointer hover:border-[#FFCC00]"
                    title="Abrir seletor de cor do sistema"
                  >
                    <input
                      type="color"
                      value={/^#[0-9a-f]{6}$/i.test(ctxTargetColor) ? ctxTargetColor : '#ffffff'}
                      onChange={(e) => applyQuickColor(e.target.value, false, contextMenu.targetKind, ctxLayer)}
                      onBlur={() => flushPendingColorUndo()}
                      className="w-3.5 h-3.5 rounded border-0 p-0 bg-transparent cursor-pointer"
                    />
                    <span>Seletor</span>
                  </label>
                </div>

                <div className="flex items-center gap-1 flex-wrap">
                  {ctxQuickSwatches.map((swatch) => (
                    <button
                      key={swatch.hex}
                      type="button"
                      onClick={() => applyQuickColor(swatch.hex, true, contextMenu.targetKind, ctxLayer)}
                      title={`${swatch.label} (${swatch.hex})`}
                      className={`w-5 h-5 rounded-md border transition-transform hover:scale-110 cursor-pointer ${
                        ctxTargetColor.toLowerCase() === swatch.hex.toLowerCase()
                          ? 'ring-2 ring-[#FFCC00] border-black'
                          : 'border-white/25'
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                    />
                  ))}
                  {ctxLayer?.type === 'logo' && ctxLayer.monochrome && (
                    <button
                      type="button"
                      onClick={() => {
                        commitHistorySnapshot(slides, 'Cor oficial do selo');
                        updateLayer(ctxLayer.id, { monochrome: false });
                      }}
                      className="px-1.5 py-0.5 rounded-md bg-surface border border-border-subtle text-[9px] font-bold hover:border-[#FFCC00] cursor-pointer"
                    >
                      Original
                    </button>
                  )}
                </div>

                {ctxHasIdvTags && (
                  <label className="flex items-center gap-1.5 text-[10px] text-fg-secondary cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={stripIdvTagsOnSolidColor}
                      onChange={(e) => setStripIdvTagsOnSolidColor(e.target.checked)}
                      className="accent-[#FFCC00]"
                    />
                    <span className="leading-tight">Limpar tags multicoloridas IDV</span>
                  </label>
                )}

                {contextColorNotice && (
                  <p className="text-[9px] text-amber-600 dark:text-amber-300 leading-snug">
                    {contextColorNotice}
                  </p>
                )}
              </div>
            )}

            {/* Controle universal de Opacidade (logo abaixo de Cor Rápida) */}
            {contextMenu.targetKind === 'layer' && ctxLayer && (
              <div className="px-2 py-1.5 mb-1 rounded-xl bg-surface-hover/50 border border-border-subtle space-y-1">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-bold uppercase tracking-wider text-fg-muted">Opacidade</span>
                  <span className="font-mono font-bold text-fg tabular-nums">
                    {Math.round(((isMultiCtx ? multiSelectionLayers[0]?.opacity : ctxLayer.opacity) ?? 1) * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(((isMultiCtx ? multiSelectionLayers[0]?.opacity : ctxLayer.opacity) ?? 1) * 100)}
                  onPointerDown={() => beginGestureSnapshot()}
                  onChange={(e) => {
                    const nextOp = Math.max(0, Math.min(1, Number(e.target.value) / 100));
                    if (isMultiCtx) {
                      updateLayersBatch(selectedLayerIds.map((id) => ({ id, patch: { opacity: nextOp } })));
                    } else {
                      updateLayer(ctxLayer.id, { opacity: nextOp });
                    }
                  }}
                  onPointerUp={() => commitGestureSnapshot('Alterar opacidade')}
                  className="w-full h-1.5 accent-[#FFCC00] cursor-pointer"
                />
              </div>
            )}

            {/* Raio da Borda para Retângulos e Cards */}
            {!isMultiCtx && ctxRadiusSupported && ctxLayer?.type === 'shape' && (
              <div className="px-2 py-1.5 mb-1 rounded-xl bg-surface-hover/50 border border-border-subtle space-y-1.5">
                <div className="flex items-center justify-between text-[10px] gap-1">
                  <span className="font-bold uppercase tracking-wider text-fg-muted">Raio da Borda</span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={0}
                      max={ctxMaxBorderRadius}
                      value={Math.round((ctxLayer as StudioShapeLayer).borderRadius ?? ((ctxLayer as StudioShapeLayer).shapeType === 'whiteboard-card' || (ctxLayer as StudioShapeLayer).shapeType === 'board' ? 24 : 0))}
                      onChange={(e) => {
                        const val = Math.max(0, Math.min(ctxMaxBorderRadius, Number(e.target.value) || 0));
                        updateLayer(ctxLayer.id, { borderRadius: val });
                      }}
                      className="w-11 px-1 py-0.5 rounded bg-surface border border-border-subtle text-right font-mono text-[10px] text-fg"
                    />
                    <span className="text-fg-muted">px</span>
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={ctxMaxBorderRadius}
                  value={Math.round((ctxLayer as StudioShapeLayer).borderRadius ?? ((ctxLayer as StudioShapeLayer).shapeType === 'whiteboard-card' ? 24 : 0))}
                  onPointerDown={() => beginGestureSnapshot()}
                  onChange={(e) => {
                    updateLayer(ctxLayer.id, { borderRadius: Number(e.target.value) });
                  }}
                  onPointerUp={() => commitGestureSnapshot('Alterar raio da borda')}
                  className="w-full h-1.5 accent-[#FFCC00] cursor-pointer"
                />
                <div className="flex items-center gap-1">
                  {[
                    { label: '0', val: 0 },
                    { label: '8', val: 8 },
                    { label: '16', val: 16 },
                    { label: '32', val: 32 },
                    { label: 'Máx', val: ctxMaxBorderRadius },
                  ].map((p) => {
                    const curR = Math.round((ctxLayer as StudioShapeLayer).borderRadius ?? ((ctxLayer as StudioShapeLayer).shapeType === 'whiteboard-card' || (ctxLayer as StudioShapeLayer).shapeType === 'board' ? 24 : 0));
                    const active = curR === p.val;
                    return (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          commitHistorySnapshot(slides, 'Preset raio da borda');
                          updateLayer(ctxLayer.id, { borderRadius: p.val });
                        }}
                        className={`flex-1 py-0.5 rounded text-[9px] font-bold border cursor-pointer ${
                          active
                            ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                            : 'bg-surface border-border-subtle text-fg-secondary hover:border-[#FFCC00]'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {isMultiCtx ? (
              <div className="space-y-0.5">
                {multiSelectionMeta.fitImagePair && (
                  <button
                    type="button"
                    onClick={() => {
                      fitImageIntoShape(multiSelectionMeta.fitImagePair!.shape.id, multiSelectionMeta.fitImagePair!.image.id);
                      setContextMenu((p) => ({ ...p, isOpen: false }));
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left bg-[#FFCC00]/15 text-[#FFCC00] hover:bg-[#FFCC00]/25 cursor-pointer font-bold"
                  >
                    <span className="material-symbols-outlined text-[15px]">crop_free</span>
                    <span>Encaixar Foto na Forma</span>
                  </button>
                )}
                {multiSelectionMeta.fitTextPair && (
                  <button
                    type="button"
                    onClick={() => {
                      fitTextIntoShape(multiSelectionMeta.fitTextPair!.shape.id, multiSelectionMeta.fitTextPair!.text.id);
                      setContextMenu((p) => ({ ...p, isOpen: false }));
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left bg-[#FFCC00]/15 text-[#FFCC00] hover:bg-[#FFCC00]/25 cursor-pointer font-bold"
                  >
                    <span className="material-symbols-outlined text-[15px]">text_fields</span>
                    <span>Encaixar Texto na Forma</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    groupSelectedLayers();
                    setContextMenu((p) => ({ ...p, isOpen: false }));
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover hover:text-[#00D4FF] cursor-pointer font-semibold"
                >
                  <span className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[15px]">workspaces</span>
                    <span>Agrupar</span>
                  </span>
                  <span className="text-[9px] text-fg-muted font-mono">Ctrl+G</span>
                </button>
                {multiSelectionMeta.hasGroupMember && (
                  <button
                    type="button"
                    onClick={() => {
                      ungroupSelectedLayers();
                      setContextMenu((p) => ({ ...p, isOpen: false }));
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-[15px]">group_off</span>
                      <span>Desagrupar</span>
                    </span>
                    <span className="text-[9px] text-fg-muted font-mono">Ctrl+Shift+G</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    mergeSelectedLayers();
                    setContextMenu((p) => ({ ...p, isOpen: false }));
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover hover:text-[#00FF66] cursor-pointer font-semibold"
                >
                  <span className="material-symbols-outlined text-[15px]">merge_type</span>
                  <span>Mesclar Seleção</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    duplicateLayersBatch(selectedLayerIds);
                    setContextMenu((p) => ({ ...p, isOpen: false }));
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover hover:text-[#FFCC00] cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">content_copy</span>
                  <span>Duplicar Seleção</span>
                </button>
                <div className="border-t border-border-subtle my-1" />
                <button
                  type="button"
                  onClick={() => {
                    removeLayersBatch(selectedLayerIds);
                    setContextMenu((p) => ({ ...p, isOpen: false }));
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-red-500 hover:bg-red-500/10 cursor-pointer font-bold"
                >
                  <span className="material-symbols-outlined text-[15px]">delete</span>
                  <span>Deletar Seleção</span>
                </button>
              </div>
            ) : contextMenu.targetKind === 'layer' && ctxLayer ? (
              <div className="space-y-0.5">
                {ctxLayer.type === 'shape' && !isLayerEffectivelyLocked(ctxLayer) && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setVaultTargetShapeId(ctxLayer.id);
                        setContextMenu((p) => ({ ...p, isOpen: false }));
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover hover:text-[#FFCC00] cursor-pointer font-semibold"
                    >
                      <span className="material-symbols-outlined text-[15px]">add_photo_alternate</span>
                      <span>{(ctxLayer as StudioShapeLayer).frameClip ? 'Trocar Foto Encaixada' : 'Encaixar Foto'}</span>
                    </button>
                    {(ctxLayer as StudioShapeLayer).frameClip && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setFrameAdjustShapeId(ctxLayer.id);
                            setContextMenu((p) => ({ ...p, isOpen: false }));
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover hover:text-[#00D4FF] cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[15px]">tune</span>
                          <span>Ajustar Enquadramento</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            unfitFromShape(ctxLayer.id, 'image');
                            setContextMenu((p) => ({ ...p, isOpen: false }));
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-amber-500 hover:bg-amber-500/10 cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[15px]">link_off</span>
                          <span>Desencaixar Foto</span>
                        </button>
                      </>
                    )}
                    {(ctxLayer as StudioShapeLayer).attachedTextId ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const tid = (ctxLayer as StudioShapeLayer).attachedTextId!;
                            setSelectedLayerId(tid);
                            setEditingTextLayerId(tid);
                            setContextMenu((p) => ({ ...p, isOpen: false }));
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover hover:text-[#FFCC00] cursor-pointer font-bold"
                        >
                          <span className="material-symbols-outlined text-[15px]">edit</span>
                          <span>Editar Texto</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            unfitFromShape(ctxLayer.id, 'text');
                            setContextMenu((p) => ({ ...p, isOpen: false }));
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-amber-500 hover:bg-amber-500/10 cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[15px]">link_off</span>
                          <span>Desencaixar Texto</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          const newTid = fitTextIntoShape(ctxLayer.id);
                          if (newTid) setEditingTextLayerId(newTid);
                          setContextMenu((p) => ({ ...p, isOpen: false }));
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover hover:text-[#FFCC00] cursor-pointer font-semibold"
                      >
                        <span className="material-symbols-outlined text-[15px]">text_fields</span>
                        <span>Adicionar Texto Dentro</span>
                      </button>
                    )}
                    <div className="border-t border-border-subtle my-1" />
                  </>
                )}
                {ctxLayer.type === 'text' && !isLayerEffectivelyLocked(ctxLayer) && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTextLayerId(ctxLayer.id);
                      setContextMenu((p) => ({ ...p, isOpen: false }));
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover hover:text-[#FFCC00] cursor-pointer font-bold"
                  >
                    <span className="material-symbols-outlined text-[15px]">edit</span>
                    <span>Editar Texto</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { duplicateLayer(ctxLayer.id); setContextMenu((p) => ({ ...p, isOpen: false })); }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover hover:text-[#FFCC00] cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">content_copy</span>
                  <span>Duplicar Camada</span>
                </button>
                <button
                  ref={moveTriggerRef}
                  type="button"
                  onMouseEnter={openMoveSubmenu}
                  onMouseLeave={scheduleCloseMoveSubmenu}
                  onClick={() => {
                    clearMoveSubmenuTimer();
                    setIsMoveSubmenuOpen((prev) => !prev);
                  }}
                  aria-haspopup="menu"
                  aria-expanded={isMoveSubmenuOpen}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left cursor-pointer transition-colors ${
                    isMoveSubmenuOpen
                      ? 'bg-surface-hover text-[#FFCC00]'
                      : 'text-fg hover:bg-surface-hover hover:text-[#FFCC00]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="material-symbols-outlined text-[15px] shrink-0">drive_file_move</span>
                    <span className="truncate">Enviar para tela</span>
                  </span>
                  <span className="material-symbols-outlined text-[15px] text-fg-muted shrink-0">chevron_right</span>
                </button>
                <button
                  type="button"
                  onClick={() => { bringLayerForward(ctxLayer.id); setContextMenu((p) => ({ ...p, isOpen: false })); }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">flip_to_front</span>
                  <span>Trazer para Frente</span>
                </button>
                <button
                  type="button"
                  onClick={() => { sendLayerBackward(ctxLayer.id); setContextMenu((p) => ({ ...p, isOpen: false })); }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">flip_to_back</span>
                  <span>Enviar para Trás</span>
                </button>
                <button
                  type="button"
                  onClick={() => { centerLayerOnStage(ctxLayer.id); setContextMenu((p) => ({ ...p, isOpen: false })); }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">filter_center_focus</span>
                  <span>Centralizar no Palco</span>
                </button>
                <button
                  type="button"
                  onClick={() => { toggleLayerLock(ctxLayer.id); setContextMenu((p) => ({ ...p, isOpen: false })); }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">{ctxLayer.locked ? 'lock_open' : 'lock'}</span>
                  <span>{ctxLayer.locked ? 'Desbloquear' : 'Bloquear'}</span>
                </button>
                {ctxLayer.type === 'image' && !ctxLayer.locked && (
                  <button
                    type="button"
                    onClick={() => { enterCropMode(ctxLayer.id); setContextMenu((p) => ({ ...p, isOpen: false })); }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">crop</span>
                    <span>Recortar Imagem (C)</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { resetLayerTransform(ctxLayer.id); setContextMenu((p) => ({ ...p, isOpen: false })); }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-fg hover:bg-surface-hover cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">restart_alt</span>
                  <span>Resetar Formato</span>
                </button>
                <div className="border-t border-border-subtle my-1" />
                <button
                  type="button"
                  onClick={() => { removeLayer(ctxLayer.id); setContextMenu((p) => ({ ...p, isOpen: false })); }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-red-500 hover:bg-red-500/10 cursor-pointer font-bold"
                >
                  <span className="material-symbols-outlined text-[15px]">delete</span>
                  <span>Deletar Elemento</span>
                </button>
              </div>
            ) : (
              <div className="px-2 py-1 text-[10px] text-fg-muted">
                Clique em uma cor acima para alterar o fundo deste slide.
              </div>
            )}
          </div>
      )}

      {/* Submenu "Enviar para tela" */}
      {contextMenu.isOpen && contextMenu.targetKind === 'layer' && ctxLayer && isMoveSubmenuOpen && (() => {
        const subThumbH = 22;
        const subThumbW = Math.max(16, Math.round(subThumbH * (dims.width / Math.max(1, dims.height))));
        const pageLimitReached = resolvedFormat.maxSlides !== null && slides.length >= resolvedFormat.maxSlides;
        return (
          <div
            ref={moveSubmenuRef}
            role="menu"
            onMouseEnter={openMoveSubmenu}
            onMouseLeave={scheduleCloseMoveSubmenu}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            style={{ left: submenuPos.left, top: submenuPos.top }}
            className="fixed z-[60] w-[220px] max-w-[calc(100vw-16px)] max-h-[min(320px,calc(100dvh-16px))] overflow-y-auto rounded-2xl bg-surface/95 border border-border-subtle p-1.5 shadow-2xl backdrop-blur-xl text-fg text-xs animate-in fade-in zoom-in-95 duration-100"
          >
            <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-fg-muted border-b border-border-subtle mb-1">
              Destino
            </div>
            <div className="space-y-0.5">
              {slides.map((slide, idx) => {
                const isCurrent = slide.id === activeSlide.id;
                const label =
                  aspectRatio === 'panfleto'
                    ? idx === 0
                      ? 'Frente'
                      : idx === 1
                        ? 'Verso'
                        : `Tela ${idx + 1}`
                    : `Tela ${idx + 1}`;
                return (
                  <button
                    key={slide.id}
                    type="button"
                    role="menuitem"
                    disabled={isCurrent}
                    // eslint-disable-next-line react-hooks/refs
                    onClick={() => handleMoveToSlide(ctxLayer.id, slide.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-left transition-colors ${
                      isCurrent
                        ? 'opacity-50 cursor-not-allowed text-fg-muted'
                        : 'text-fg hover:bg-surface-hover hover:text-[#FFCC00] cursor-pointer'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="rounded overflow-hidden border border-border-subtle shrink-0 bg-black/20">
                        <SlideThumbnail
                          slide={slide}
                          isActive={false}
                          thumbW={subThumbW}
                          thumbH={subThumbH}
                          fullW={dims.width}
                          fullH={dims.height}
                        />
                      </span>
                      <span className="truncate font-medium">{label}</span>
                    </span>
                    {isCurrent && (
                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-surface-hover text-fg-muted shrink-0">
                        Atual
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="border-t border-border-subtle my-1" />
            <button
              type="button"
              role="menuitem"
              disabled={pageLimitReached}
              onClick={() => handleMoveToSlide(ctxLayer.id, 'new')}
              title={
                pageLimitReached
                  ? resolvedFormat.isSinglePageOnly
                    ? 'Página única: não permite múltiplas telas'
                    : 'Limite de telas atingido neste formato'
                  : 'Criar nova tela e mover elemento'
              }
              className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left font-semibold transition-colors ${
                pageLimitReached
                  ? 'opacity-40 cursor-not-allowed text-fg-muted'
                  : 'text-fg hover:bg-surface-hover hover:text-[#FFCC00] cursor-pointer'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]">add</span>
              <span>Nova tela</span>
            </button>
          </div>
        );
      })()}

      {/* Toast discreto de confirmação de movimentação */}
      {moveToast && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed bottom-5 left-1/2 -translate-x-1/2 z-[70] px-3.5 py-2 rounded-xl bg-surface/95 border border-border-subtle shadow-xl backdrop-blur-xl text-xs font-medium text-fg flex items-center gap-2 animate-in fade-in slide-in-from-bottom-2 duration-150"
        >
          <span className="material-symbols-outlined text-[15px] text-emerald-500 shrink-0">check_circle</span>
          <span>{moveToast}</span>
        </div>
      )}

      {/* Dicas Rápidas de Equilíbrio Visual */}
      {showCompositionTips && (
        <div className="px-3 py-1.5 rounded-xl bg-surface/95 border border-emerald-500/35 text-[11px] text-fg shadow-md backdrop-blur-md flex items-center gap-2 max-w-md text-center animate-in fade-in">
          <span className="material-symbols-outlined text-[15px] text-emerald-500 shrink-0">lightbulb</span>
          <span>{activeTipText}</span>
        </div>
      )}

      {/* Popover de Ajuste de Enquadramento da Foto Encaixada */}
      {frameAdjustShapeId && (() => {
        const fShape = activeSlide.layers.find((l) => l.id === frameAdjustShapeId && l.type === 'shape') as StudioShapeLayer | undefined;
        if (!fShape?.frameClip) return null;
        const fc = fShape.frameClip;
        return (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="fixed bottom-6 right-6 z-50 w-64 rounded-2xl bg-surface/95 border border-border-subtle p-3 shadow-2xl backdrop-blur-xl text-xs space-y-2.5"
          >
            <div className="flex items-center justify-between border-b border-border-subtle pb-1.5">
              <span className="font-bold text-fg">Enquadramento • {fShape.name}</span>
              <button
                type="button"
                onClick={() => setFrameAdjustShapeId(null)}
                className="p-0.5 rounded hover:bg-surface-hover text-fg-muted hover:text-fg cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px]">close</span>
              </button>
            </div>
            <label className="block space-y-1">
              <div className="flex justify-between text-[10px] text-fg-secondary font-bold">
                <span>Zoom</span>
                <span>{fc.zoom.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={fc.zoom}
                onPointerDown={() => beginGestureSnapshot()}
                onChange={(e) => updateLayer(fShape.id, { frameClip: { ...fc, zoom: Number(e.target.value) } })}
                onPointerUp={() => commitGestureSnapshot('Zoom da foto encaixada')}
                className="w-full h-1.5 accent-[#FFCC00] cursor-pointer"
              />
            </label>
            <label className="block space-y-1">
              <div className="flex justify-between text-[10px] text-fg-secondary font-bold">
                <span>Posição Horizontal</span>
                <span>{Math.round(fc.panX * 100)}%</span>
              </div>
              <input
                type="range"
                min={-50}
                max={50}
                step={1}
                value={Math.round(fc.panX * 100)}
                onPointerDown={() => beginGestureSnapshot()}
                onChange={(e) => updateLayer(fShape.id, { frameClip: { ...fc, panX: Number(e.target.value) / 100 } })}
                onPointerUp={() => commitGestureSnapshot('Pan X da foto encaixada')}
                className="w-full h-1.5 accent-[#FFCC00] cursor-pointer"
              />
            </label>
            <label className="block space-y-1">
              <div className="flex justify-between text-[10px] text-fg-secondary font-bold">
                <span>Posição Vertical</span>
                <span>{Math.round(fc.panY * 100)}%</span>
              </div>
              <input
                type="range"
                min={-50}
                max={50}
                step={1}
                value={Math.round(fc.panY * 100)}
                onPointerDown={() => beginGestureSnapshot()}
                onChange={(e) => updateLayer(fShape.id, { frameClip: { ...fc, panY: Number(e.target.value) / 100 } })}
                onPointerUp={() => commitGestureSnapshot('Pan Y da foto encaixada')}
                className="w-full h-1.5 accent-[#FFCC00] cursor-pointer"
              />
            </label>
          </div>
        );
      })()}

      {/* Seletor de Foto do Cofre para Encaixar na Forma */}
      <StudioVaultBrowserModal
        isOpen={Boolean(vaultTargetShapeId)}
        onClose={() => setVaultTargetShapeId(null)}
        onUploadClick={() => setVaultTargetShapeId(null)}
        scope={scope}
        orgSlug={isPersonalScope ? undefined : (orgSlug || tokens.themeId)}
        organizationId={isPersonalScope ? undefined : (organizationId || undefined)}
        orgDisplayName={isPersonalScope ? 'Cofre Pessoal' : (tokens.displayName || tokens.themeId?.toUpperCase() || 'Org')}
        onSelect={(item: VaultBrowserSelectedItem) => {
          if (vaultTargetShapeId) {
            commitHistorySnapshot(slides, 'Encaixar foto na forma');
            updateLayer(vaultTargetShapeId, {
              frameClip: {
                src: item.streamUrl,
                resolvedUrl: item.streamUrl,
                zoom: 1,
                panX: 0,
                panY: 0,
              },
            });
          }
          setVaultTargetShapeId(null);
        }}
      />
      {/* Pílula flutuante de navegação de telas + Undo/Redo ACIMA do canvas (topo central) */}
      <div ref={slideMenuRef} data-stage-ui="true" className="absolute top-2.5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 pointer-events-auto">
        <div className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-surface/95 border border-border-subtle shadow-md backdrop-blur-md">
          <button
            type="button"
            disabled={!canUndo}
            onClick={undo}
            title="Desfazer (Ctrl+Z)"
            aria-label="Desfazer"
            className="p-1 rounded-full text-fg hover:bg-elevated disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
          >
            <span className="material-symbols-outlined text-[15px]">undo</span>
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={redo}
            title="Refazer (Ctrl+Y)"
            aria-label="Refazer"
            className="p-1 rounded-full text-fg hover:bg-elevated disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
          >
            <span className="material-symbols-outlined text-[15px]">redo</span>
          </button>
        </div>
        <div className="relative">
          <button
            type="button"
            onClick={() => setSlideMenuOpen((v) => !v)}
            className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface/95 border border-border-subtle shadow-md backdrop-blur-md text-xs font-bold text-fg hover:bg-elevated cursor-pointer"
          >
            <span>
              {Math.max(1, slides.findIndex((s) => s.id === activeSlide.id) + 1)} / {slides.length}
            </span>
            <span className="material-symbols-outlined text-[14px] text-fg-muted">
              {slideMenuOpen ? 'expand_less' : 'expand_more'}
            </span>
          </button>
          {slideMenuOpen && (
            <div className="absolute top-full mt-2 left-1/2 -translate-x-1/2 w-60 rounded-2xl bg-surface border border-border-subtle shadow-2xl p-2 space-y-1 z-40">
              {slides.map((s, idx) => (
                <div
                  key={s.id}
                  draggable={slides.length > 1}
                  onDragStart={() => setDragSlideIdx(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragSlideIdx !== null && dragSlideIdx !== idx) {
                      reorderSlides(dragSlideIdx, idx);
                    }
                    setDragSlideIdx(null);
                  }}
                  onDragEnd={() => setDragSlideIdx(null)}
                  className={`flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-xl text-xs transition-colors ${
                    s.id === activeSlide.id ? 'bg-elevated font-bold text-fg' : 'text-fg-muted hover:bg-elevated/60'
                  } ${dragSlideIdx === idx ? 'opacity-50' : ''}`}
                >
                  {slides.length > 1 && (
                    <span className="material-symbols-outlined text-[13px] text-fg-muted cursor-grab shrink-0">
                      drag_indicator
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSlideId(s.id);
                      setSlideMenuOpen(false);
                    }}
                    className="flex-1 text-left truncate cursor-pointer"
                  >
                    Tela {idx + 1}
                  </button>
                  {idx > 0 && (
                    <button
                      type="button"
                      onClick={() => reorderSlides(idx, idx - 1)}
                      title="Mover para cima"
                      className="p-0.5 rounded hover:bg-app text-fg-muted hover:text-fg cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[13px]">arrow_upward</span>
                    </button>
                  )}
                  {idx < slides.length - 1 && (
                    <button
                      type="button"
                      onClick={() => reorderSlides(idx, idx + 1)}
                      title="Mover para baixo"
                      className="p-0.5 rounded hover:bg-app text-fg-muted hover:text-fg cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[13px]">arrow_downward</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => duplicateSlide(s.id)}
                    title="Duplicar tela"
                    className="p-1 rounded-lg hover:bg-app text-fg-muted hover:text-fg cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[14px]">content_copy</span>
                  </button>
                  {slides.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeSlide(s.id)}
                      title="Excluir tela"
                      className="p-1 rounded-lg hover:bg-red-500/15 text-fg-muted hover:text-red-500 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[14px]">delete</span>
                    </button>
                  )}
                </div>
              ))}
              {(resolvedFormat.maxSlides === null || slides.length < resolvedFormat.maxSlides) && (
                <button
                  type="button"
                  onClick={() => {
                    addSlide();
                    setSlideMenuOpen(false);
                  }}
                  className="w-full flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-xl border border-dashed border-border-subtle text-xs font-semibold text-fg hover:bg-elevated cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">add</span>
                  <span>Nova tela</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Setas laterais ‹ / › + Preview real da tela vizinha / Canvas fantasma + Nova tela (trava composta) */}
      {viewportZoom <= 1.01 && !isDraggingBody && !resizingHandle && !isRotating && stageSize.height > 0 && (() => {
        const curIdx = slides.findIndex((s) => s.id === activeSlide.id);
        const prevSlide = curIdx > 0 ? slides[curIdx - 1] : null;
        const nextSlide = curIdx >= 0 && curIdx < slides.length - 1 ? slides[curIdx + 1] : null;
        const canAddMore = resolvedFormat.maxSlides === null || slides.length < resolvedFormat.maxSlides;
        const rightSideStyle: React.CSSProperties = {
          left: `calc(50% + ${stageSize.width / 2}px + 14px)`,
          top: '50%',
          transform: 'translateY(-50%)',
          width: stageSize.width,
          height: stageSize.height,
        };
        const leftSideStyle: React.CSSProperties = {
          right: `calc(50% + ${stageSize.width / 2}px + 14px)`,
          top: '50%',
          transform: 'translateY(-50%)',
          width: stageSize.width,
          height: stageSize.height,
        };

        return (
          <>
            {prevSlide && (
              <>
                <button
                  type="button"
                  data-stage-ui="true"
                  onClick={() => setActiveSlideId(prevSlide.id)}
                  title={`Tela anterior (Tela ${curIdx})`}
                  aria-label="Tela anterior"
                  className="absolute left-2 top-1/2 -translate-y-1/2 z-30 w-8 h-8 rounded-full bg-surface/90 border border-border-subtle shadow-md flex items-center justify-center text-fg hover:bg-elevated cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">chevron_left</span>
                </button>
                <button
                  type="button"
                  data-stage-ui="true"
                  onClick={() => setActiveSlideId(prevSlide.id)}
                  title={`Ir para Tela ${curIdx}`}
                  style={{ ...leftSideStyle, backgroundColor: prevSlide.backgroundColor || '#07090e' }}
                  className="hidden lg:flex absolute z-20 rounded-2xl border border-border-subtle opacity-45 hover:opacity-85 overflow-hidden shadow-lg transition-opacity cursor-pointer"
                >
                  <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-surface/90 text-[10px] font-bold text-fg shadow">
                    Tela {curIdx}
                  </span>
                </button>
              </>
            )}

            {nextSlide ? (
              <>
                <button
                  type="button"
                  data-stage-ui="true"
                  onClick={() => setActiveSlideId(nextSlide.id)}
                  title={`Próxima tela (Tela ${curIdx + 2})`}
                  aria-label="Próxima tela"
                  className="absolute right-2 top-1/2 -translate-y-1/2 z-30 w-8 h-8 rounded-full bg-surface/90 border border-border-subtle shadow-md flex items-center justify-center text-fg hover:bg-elevated cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">chevron_right</span>
                </button>
                <button
                  type="button"
                  data-stage-ui="true"
                  onClick={() => setActiveSlideId(nextSlide.id)}
                  title={`Ir para Tela ${curIdx + 2}`}
                  style={{ ...rightSideStyle, backgroundColor: nextSlide.backgroundColor || '#07090e' }}
                  className="hidden lg:flex absolute z-20 rounded-2xl border border-border-subtle opacity-55 hover:opacity-90 overflow-hidden shadow-lg transition-opacity cursor-pointer"
                >
                  {nextSlide.layers.slice(0, 6).map((l) => (
                    <div
                      key={l.id}
                      className="pointer-events-none absolute overflow-hidden"
                      style={{
                        left: `${l.x * 100}%`,
                        top: `${l.y * 100}%`,
                        width: `${l.width * 100}%`,
                        height: `${l.height * 100}%`,
                        opacity: l.opacity ?? 1,
                      }}
                    >
                      {l.type === 'text' && (
                        <span
                          className="block truncate font-bold"
                          style={{ color: l.color || '#ffffff', fontSize: Math.max(8, Math.round((l.fontSize || 24) * 0.25)) }}
                        >
                          {l.text}
                        </span>
                      )}
                      {l.type === 'shape' && (
                        <div
                          className="w-full h-full rounded"
                          style={{ backgroundColor: l.fillColor || 'rgba(255,255,255,0.2)' }}
                        />
                      )}
                    </div>
                  ))}
                  <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-surface/90 text-[10px] font-bold text-fg shadow">
                    Tela {curIdx + 2}
                  </span>
                </button>
              </>
            ) : canAddMore ? (
              <>
                <button
                  type="button"
                  data-stage-ui="true"
                  onClick={() => addSlide()}
                  title="Adicionar nova tela ao carrossel"
                  aria-label="Nova tela"
                  className="sm:hidden absolute right-2 top-1/2 -translate-y-1/2 z-30 w-8 h-8 rounded-full bg-surface/95 border border-dashed border-accent-primary shadow-md flex items-center justify-center text-fg hover:bg-elevated cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[18px]">add</span>
                </button>
                <button
                  type="button"
                  data-stage-ui="true"
                  onClick={() => addSlide()}
                  title="Adicionar nova tela ao carrossel"
                  style={rightSideStyle}
                  className="hidden sm:flex absolute z-20 rounded-2xl border-2 border-dashed border-border-subtle bg-surface/25 hover:bg-surface/55 backdrop-blur-xs flex-col items-center justify-center gap-2 text-fg-muted hover:text-fg transition-all cursor-pointer group"
                >
                  <span className="w-11 h-11 rounded-full border border-dashed border-border-subtle bg-surface/80 group-hover:bg-elevated flex items-center justify-center shadow-sm">
                    <span className="material-symbols-outlined text-[24px]">add</span>
                  </span>
                  <span className="text-xs font-bold">Nova tela</span>
                </button>
              </>
            ) : null}
          </>
        );
      })()}
    </div>
  );
}

// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useRef, useState, useEffect, useCallback } from 'react';
import { useStudio } from './StudioContext';
import { useOptionalStudioHostAdapter } from '../host-adapter';
import { StudioLiveSlider } from './StudioLiveSlider';
import type { StudioImageLayer } from './types';
import { createMaskThumbnail, persistMaskBlobToVault } from '../lib/smart-segmentation';

type BrushShape = 'freehand' | 'circle' | 'rect' | 'ellipse' | 'hexagon';
type BrushEngineMode = 'manual' | 'smart';

const CANVAS_DIM = 800;

export function StudioMaskBrushModal() {
  const {
    maskModalLayerId,
    setMaskModalLayerId,
    maskModalMaskId,
    setMaskModalMaskId,
    activeSlide,
    updateLayer,
  } = useStudio();
  const adapter = useOptionalStudioHostAdapter();

  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceImageDataRef = useRef<ImageData | null>(null);
  const smartSeedRef = useRef<{ r: number; g: number; b: number; lum: number } | null>(null);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  const [brushSize, setBrushSize] = useState(44);
  const [feather, setFeather] = useState(25); // 0..100%
  const [flow, setFlow] = useState(85); // 10..100%
  const [brushMode, setBrushMode] = useState<'add' | 'erase'>('add');
  const [engineMode, setEngineMode] = useState<BrushEngineMode>('smart');
  const [brushShape, setBrushShape] = useState<BrushShape>('freehand');
  const [showOverlay, setShowOverlay] = useState(true);
  const [isDrawing, setIsDrawing] = useState(false);
  const [isCutout, setIsCutout] = useState(true);
  const [saving, setSaving] = useState(false);

  const targetLayer = activeSlide.layers.find(
    (l) => l.id === maskModalLayerId && l.type === 'image'
  ) as StudioImageLayer | undefined;

  const targetMaskItem =
    targetLayer && maskModalMaskId
      ? targetLayer.masks?.find((m) => m.id === maskModalMaskId)
      : undefined;

  const closeModal = useCallback(() => {
    setMaskModalMaskId(null);
    setMaskModalLayerId(null);
  }, [setMaskModalLayerId, setMaskModalMaskId]);

  useEffect(() => {
    if (!maskModalLayerId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeModal();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [maskModalLayerId, closeModal]);

  const redrawOverlay = useCallback(() => {
    const display = displayCanvasRef.current;
    const mask = maskCanvasRef.current;
    if (!display || !mask) return;
    const dCtx = display.getContext('2d');
    if (!dCtx) return;
    dCtx.clearRect(0, 0, display.width, display.height);
    if (!showOverlay) return;
    dCtx.save();
    dCtx.drawImage(mask, 0, 0, display.width, display.height);
    dCtx.globalCompositeOperation = 'source-in';
    dCtx.fillStyle = 'rgba(255, 30, 30, 0.45)';
    dCtx.fillRect(0, 0, display.width, display.height);
    dCtx.restore();
  }, [showOverlay]);

  useEffect(() => {
    redrawOverlay();
  }, [redrawOverlay]);

  useEffect(() => {
    if (!targetLayer) return;
    if (!maskCanvasRef.current) {
      const mc = document.createElement('canvas');
      mc.width = CANVAS_DIM;
      mc.height = CANVAS_DIM;
      maskCanvasRef.current = mc;
    }
    const maskCanvas = maskCanvasRef.current;
    const mCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
    if (!mCtx) return;
    mCtx.clearRect(0, 0, CANVAS_DIM, CANVAS_DIM);

    const existingMaskUrl = targetMaskItem
      ? targetMaskItem.resolvedUrl || targetMaskItem.localMaskDataUrl
      : targetLayer.maskDataUrl;

    if (existingMaskUrl) {
      const mImg = new Image();
      mImg.crossOrigin = 'anonymous';
      mImg.onload = () => {
        mCtx.drawImage(mImg, 0, 0, CANVAS_DIM, CANVAS_DIM);
        redrawOverlay();
      };
      mImg.src = existingMaskUrl;
    } else {
      redrawOverlay();
    }

    if (targetMaskItem?.kind === 'brush') {
      setEngineMode('manual');
    } else if (targetMaskItem?.kind === 'smart-brush') {
      setEngineMode('smart');
    }
    setIsCutout(targetLayer.filters?.isCutoutMask !== false);

    // Amostra pixels da imagem-alvo para o Pincel Inteligente (Edge-Aware)
    sourceImageDataRef.current = null;
    const srcUrl = targetLayer.resolvedUrl || targetLayer.src;
    if (srcUrl) {
      const sImg = new Image();
      sImg.crossOrigin = 'anonymous';
      sImg.onload = () => {
        try {
          const sc = document.createElement('canvas');
          sc.width = CANVAS_DIM;
          sc.height = CANVAS_DIM;
          const sCtx = sc.getContext('2d', { willReadFrequently: true });
          if (!sCtx) return;
          const iw = Math.max(1, sImg.naturalWidth || sImg.width);
          const ih = Math.max(1, sImg.naturalHeight || sImg.height);
          const scale = Math.min(CANVAS_DIM / iw, CANVAS_DIM / ih);
          const dw = iw * scale;
          const dh = ih * scale;
          const dx = (CANVAS_DIM - dw) / 2;
          const dy = (CANVAS_DIM - dh) / 2;
          sCtx.drawImage(sImg, dx, dy, dw, dh);
          sourceImageDataRef.current = sCtx.getImageData(0, 0, CANVAS_DIM, CANVAS_DIM);
        } catch {
          sourceImageDataRef.current = null;
        }
      };
      sImg.src = srcUrl;
    }
  }, [targetLayer, targetMaskItem, redrawOverlay]);

  const getCanvasCoords = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = displayCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (canvas.width / Math.max(1, rect.width)),
      y: (e.clientY - rect.top) * (canvas.height / Math.max(1, rect.height)),
    };
  }, []);

  const sampleSeedAt = useCallback((x: number, y: number) => {
    const src = sourceImageDataRef.current;
    if (!src) {
      smartSeedRef.current = null;
      return;
    }
    const ix = Math.max(0, Math.min(CANVAS_DIM - 1, Math.round(x)));
    const iy = Math.max(0, Math.min(CANVAS_DIM - 1, Math.round(y)));
    const off = (iy * CANVAS_DIM + ix) * 4;
    const r = src.data[off];
    const g = src.data[off + 1];
    const b = src.data[off + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    smartSeedRef.current = { r, g, b, lum };
  }, []);

  const drawSmartDab = useCallback(
    (cx: number, cy: number) => {
      const mask = maskCanvasRef.current;
      const src = sourceImageDataRef.current;
      const seed = smartSeedRef.current;
      if (!mask || !src || !seed) return false;
      const mCtx = mask.getContext('2d', { willReadFrequently: true });
      if (!mCtx) return false;

      const r = Math.max(2, brushSize / 2);
      const x0 = Math.max(1, Math.floor(cx - r));
      const y0 = Math.max(1, Math.floor(cy - r));
      const x1 = Math.min(CANVAS_DIM - 2, Math.ceil(cx + r));
      const y1 = Math.min(CANVAS_DIM - 2, Math.ceil(cy + r));
      const bw = x1 - x0 + 1;
      const bh = y1 - y0 + 1;
      if (bw <= 0 || bh <= 0) return false;

      const maskPatch = mCtx.getImageData(x0, y0, bw, bh);
      const mData = maskPatch.data;
      const sData = src.data;
      const innerR = r * (1 - feather / 100);
      const flowAlpha = Math.max(0.05, Math.min(1, flow / 100));
      const isErase = brushMode === 'erase';

      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const dist = Math.hypot(px - cx, py - cy);
          if (dist > r) continue;

          let radial = 1;
          if (dist > innerR && r > innerR) {
            const t = (dist - innerR) / (r - innerR);
            radial = 1 - t * t * (3 - 2 * t);
          }

          const sOff = (py * CANVAS_DIM + px) * 4;
          const pr = sData[sOff];
          const pg = sData[sOff + 1];
          const pb = sData[sOff + 2];
          const colorDist = Math.hypot(pr - seed.r, pg - seed.g, pb - seed.b);

          // Gradiente local (Sobel simplificado 4-vizinhos) para travar em bordas fortes
          const leftLum = 0.299 * sData[sOff - 4] + 0.587 * sData[sOff - 3] + 0.114 * sData[sOff - 2];
          const rightLum = 0.299 * sData[sOff + 4] + 0.587 * sData[sOff + 5] + 0.114 * sData[sOff + 6];
          const upOff = sOff - CANVAS_DIM * 4;
          const downOff = sOff + CANVAS_DIM * 4;
          const upLum = 0.299 * sData[upOff] + 0.587 * sData[upOff + 1] + 0.114 * sData[upOff + 2];
          const downLum = 0.299 * sData[downOff] + 0.587 * sData[downOff + 1] + 0.114 * sData[downOff + 2];
          const edgeMag = Math.abs(rightLum - leftLum) + Math.abs(downLum - upLum);

          const colorWeight = Math.max(0, Math.min(1, 1 - colorDist / 68));
          const edgePenalty = edgeMag > 48 ? Math.max(0.1, 1 - (edgeMag - 48) / 90) : 1;
          const weight = radial * colorWeight * edgePenalty * flowAlpha;
          if (weight <= 0.01) continue;

          const pIdx = ((py - y0) * bw + (px - x0)) * 4;
          const curA = mData[pIdx + 3] / 255;
          const nextA = isErase ? Math.max(0, curA - weight) : Math.min(1, curA + weight * (1 - curA));
          mData[pIdx] = 255;
          mData[pIdx + 1] = 255;
          mData[pIdx + 2] = 255;
          mData[pIdx + 3] = Math.round(nextA * 255);
        }
      }

      mCtx.putImageData(maskPatch, x0, y0);
      return true;
    },
    [brushMode, brushSize, feather, flow]
  );

  const drawShape = useCallback((ctx: CanvasRenderingContext2D, x: number, y: number, r: number, shape: BrushShape) => {
    ctx.beginPath();
    if (shape === 'rect') {
      ctx.rect(x - r, y - r, r * 2, r * 2);
    } else if (shape === 'ellipse') {
      ctx.ellipse(x, y, r * 1.4, r * 0.8, 0, 0, Math.PI * 2);
    } else if (shape === 'hexagon') {
      for (let i = 0; i < 6; i++) {
        const angle = (i * Math.PI) / 3;
        const hx = x + r * Math.cos(angle);
        const hy = y + r * Math.sin(angle);
        if (i === 0) ctx.moveTo(hx, hy);
        else ctx.lineTo(hx, hy);
      }
      ctx.closePath();
    } else {
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fill();
  }, []);

  const drawStrokeSegment = useCallback(
    (from: { x: number; y: number } | null, to: { x: number; y: number }) => {
      const mask = maskCanvasRef.current;
      if (!mask) return;
      const ctx = mask.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      if (engineMode === 'smart' && brushShape === 'freehand' && sourceImageDataRef.current && smartSeedRef.current) {
        const steps = from ? Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(4, brushSize * 0.25))) : 1;
        for (let i = 0; i < steps; i++) {
          const t = from ? (i + 1) / steps : 1;
          const ix = from ? from.x + (to.x - from.x) * t : to.x;
          const iy = from ? from.y + (to.y - from.y) * t : to.y;
          drawSmartDab(ix, iy);
        }
        redrawOverlay();
        return;
      }

      ctx.save();
      ctx.globalCompositeOperation = brushMode === 'erase' ? 'destination-out' : 'source-over';
      ctx.globalAlpha = Math.max(0.05, Math.min(1, flow / 100));
      const blurPx = Math.round((brushSize * (feather / 100)) * 0.35);
      ctx.filter = blurPx > 0 ? `blur(${blurPx}px)` : 'none';
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#ffffff';

      if (brushShape === 'freehand' && from) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = brushSize;
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
      } else {
        drawShape(ctx, to.x, to.y, brushSize / 2, brushShape);
      }
      ctx.restore();
      redrawOverlay();
    },
    [brushMode, brushSize, brushShape, drawShape, drawSmartDab, engineMode, feather, flow, redrawOverlay]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDrawing(true);
    const pt = getCanvasCoords(e);
    if (engineMode === 'smart') {
      sampleSeedAt(pt.x, pt.y);
    }
    lastPointRef.current = pt;
    drawStrokeSegment(null, pt);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const pt = getCanvasCoords(e);
    drawStrokeSegment(lastPointRef.current, pt);
    lastPointRef.current = pt;
  };

  const handlePointerUp = () => {
    setIsDrawing(false);
    lastPointRef.current = null;
  };

  const handleInvertMask = () => {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    const ctx = mask.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.globalCompositeOperation = 'xor';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, mask.width, mask.height);
    ctx.restore();
    redrawOverlay();
  };

  const handleClearMask = () => {
    const mask = maskCanvasRef.current;
    if (!mask) return;
    mask.getContext('2d')?.clearRect(0, 0, mask.width, mask.height);
    redrawOverlay();
  };

  const handleSaveMask = async () => {
    const mask = maskCanvasRef.current;
    if (!targetLayer || !mask) return;
    setSaving(true);
    try {
      const dataUrl = mask.toDataURL('image/png');
      const maskBlob = await new Promise<Blob | null>((resolve) => mask.toBlob(resolve, 'image/png'));

      if (targetMaskItem && maskBlob) {
        const [thumb, persisted] = await Promise.all([
          createMaskThumbnail(maskBlob),
          persistMaskBlobToVault({
            maskId: targetMaskItem.id,
            maskBlob,
            fallbackDataUrl: dataUrl,
            organizationId: targetLayer.vaultRef?.organizationId || undefined,
            adapter,
          }),
        ]);
        const nextMasks = (targetLayer.masks || []).map((m) =>
          m.id === targetMaskItem.id
            ? {
                ...m,
                assetId: persisted.assetId,
                vaultRelativePath: persisted.vaultRelativePath,
                resolvedUrl: persisted.resolvedUrl,
                localMaskDataUrl: persisted.localMaskDataUrl,
                thumbnailUrl: thumb || m.thumbnailUrl,
              }
            : m
        );
        updateLayer(targetLayer.id, { masks: nextMasks });
      } else {
        updateLayer(targetLayer.id, {
          maskDataUrl: dataUrl,
          filters: {
            ...(targetLayer.filters || {
              brightness: 100,
              contrast: 100,
              saturation: 100,
              blur: 0,
              grayscale: 0,
              sepia: 0,
              overlayDark: 0,
              temperature: 0,
              vignette: 0,
            }),
            isCutoutMask: isCutout,
            targetMaskAreaOnly: !isCutout,
          },
        });
      }
      closeModal();
    } finally {
      setSaving(false);
    }
  };

  if (!maskModalLayerId || !targetLayer) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-in fade-in"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closeModal();
      }}
    >
      <div className="bg-surface border border-border-subtle rounded-3xl p-4 sm:p-5 max-w-2xl w-full shadow-2xl flex flex-col gap-3 text-fg">
        <div className="flex items-center justify-between border-b border-border-subtle pb-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-[20px] text-red-400">
              {engineMode === 'smart' ? 'auto_fix_high' : 'brush'}
            </span>
            <h3 className="text-sm font-bold text-fg uppercase tracking-wider truncate">
              {targetMaskItem ? `${targetMaskItem.name} • ` : 'Máscara • '}
              {targetLayer.name}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowOverlay((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border cursor-pointer ${
                showOverlay
                  ? 'bg-red-500/20 text-red-400 border-red-500/40'
                  : 'bg-surface-hover text-fg-secondary border-border-subtle'
              }`}
              title="Mostrar/ocultar sobreposição vermelha"
            >
              <span className="material-symbols-outlined text-[14px]">
                {showOverlay ? 'visibility' : 'visibility_off'}
              </span>
              <span>Mostrar Sobreposição</span>
            </button>
            <button type="button" onClick={closeModal} className="p-1 rounded-lg text-fg-muted hover:text-fg cursor-pointer">
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
        </div>

        {/* Toolbar de Modos + Pincel Inteligente */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-hover/50 p-2.5 rounded-2xl border border-border-subtle text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setEngineMode('smart')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl font-bold cursor-pointer ${
                engineMode === 'smart' ? 'bg-[#FFCC00] text-black' : 'bg-surface text-fg-secondary border border-border-subtle'
              }`}
            >
              <span className="material-symbols-outlined text-[14px]">auto_fix_high</span>
              <span>Pincel Inteligente</span>
            </button>
            <button
              type="button"
              onClick={() => setEngineMode('manual')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl font-bold cursor-pointer ${
                engineMode === 'manual' ? 'bg-[#FFCC00] text-black' : 'bg-surface text-fg-secondary border border-border-subtle'
              }`}
            >
              <span className="material-symbols-outlined text-[14px]">brush</span>
              <span>Manual</span>
            </button>

            <span className="w-px h-4 bg-border-subtle mx-0.5" />

            <button
              type="button"
              onClick={() => setBrushMode('add')}
              className={`px-2.5 py-1 rounded-xl font-bold cursor-pointer ${
                brushMode === 'add' ? 'bg-red-500 text-white' : 'bg-surface text-fg-secondary border border-border-subtle'
              }`}
            >
              Pintar
            </button>
            <button
              type="button"
              onClick={() => setBrushMode('erase')}
              className={`px-2.5 py-1 rounded-xl font-bold cursor-pointer ${
                brushMode === 'erase' ? 'bg-red-500 text-white' : 'bg-surface text-fg-secondary border border-border-subtle'
              }`}
            >
              Borracha
            </button>
            <button
              type="button"
              onClick={handleInvertMask}
              className="px-2.5 py-1 rounded-xl bg-amber-400/20 text-amber-700 dark:text-amber-300 font-semibold hover:bg-amber-400/30 cursor-pointer"
            >
              Inverter
            </button>
            <button
              type="button"
              onClick={handleClearMask}
              className="px-2 py-1 rounded-xl bg-surface text-fg-muted hover:text-fg border border-border-subtle cursor-pointer"
            >
              Limpar
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-fg-muted text-[11px]">Forma:</span>
            {(['freehand', 'circle', 'rect', 'ellipse', 'hexagon'] as BrushShape[]).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setBrushShape(s)}
                className={`px-2 py-0.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                  brushShape === s ? 'bg-[#FFCC00] text-black' : 'bg-surface text-fg-muted border border-border-subtle'
                }`}
              >
                {s === 'freehand' ? 'Livre' : s === 'circle' ? 'Círculo' : s === 'rect' ? 'Ret' : s === 'ellipse' ? 'Elipse' : 'Hex'}
              </button>
            ))}
          </div>
        </div>

        {/* Sliders: Tamanho, Difusão (Feather), Fluxo/Opacidade */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 px-1">
          <StudioLiveSlider
            id="mask-brush-size"
            label="Tamanho"
            value={brushSize}
            min={5}
            max={200}
            defaultValue={44}
            unit="px"
            transparentScrub={false}
            onChange={setBrushSize}
          />
          <StudioLiveSlider
            id="mask-brush-feather"
            label="Difusão (Feather)"
            value={feather}
            min={0}
            max={100}
            defaultValue={25}
            unit="%"
            transparentScrub={false}
            onChange={setFeather}
          />
          <StudioLiveSlider
            id="mask-brush-flow"
            label="Fluxo / Opacidade"
            value={flow}
            min={10}
            max={100}
            defaultValue={85}
            unit="%"
            transparentScrub={false}
            onChange={setFlow}
          />
        </div>

        {!targetMaskItem && (
          <div className="flex items-center gap-4 text-xs px-1">
            <label className="flex items-center gap-2 text-fg-secondary cursor-pointer">
              <input type="radio" name="maskType" checked={isCutout} onChange={() => setIsCutout(true)} className="accent-red-500" />
              <span>Recorte Total (Cutout)</span>
            </label>
            <label className="flex items-center gap-2 text-fg-secondary cursor-pointer">
              <input type="radio" name="maskType" checked={!isCutout} onChange={() => setIsCutout(false)} className="accent-red-500" />
              <span>Edição Seletiva</span>
            </label>
          </div>
        )}

        {/* Visualizador com Sobreposição Vermelha Real Semitransparente rgba(255, 30, 30, 0.45) */}
        <div className="relative w-full aspect-square max-h-[340px] rounded-2xl overflow-hidden bg-black/80 border border-border-subtle flex items-center justify-center">
          <img
            src={targetLayer.resolvedUrl || targetLayer.src}
            alt="Preview"
            crossOrigin="anonymous"
            className="absolute inset-0 w-full h-full object-contain pointer-events-none"
          />
          <canvas
            ref={displayCanvasRef}
            width={CANVAS_DIM}
            height={CANVAS_DIM}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="absolute inset-0 w-full h-full cursor-crosshair touch-none"
          />
        </div>

        <div className="flex items-center justify-between pt-1">
          <span className="text-[11px] text-fg-muted">
            {engineMode === 'smart'
              ? 'Auto-Mask ativo: detecta cor e bordas locais sob o cursor.'
              : 'Modo manual: traço direto na máscara.'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={closeModal}
              className="px-3.5 py-1.5 rounded-xl text-xs font-bold text-fg-secondary hover:bg-surface-hover cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveMask}
              className="px-4 py-1.5 rounded-xl text-xs font-bold bg-[#FFCC00] text-black hover:bg-[#FFD633] shadow-md disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Salvando...' : 'Salvar Máscara'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

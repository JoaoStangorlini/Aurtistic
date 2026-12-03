// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ASPECT_DIMENSIONS, type AspectRatioKey, type StudioSlide } from './types';
import { renderSlideToCanvas } from '../lib/canvas-renderer';
import { useOrganizationBrand } from './OrganizationBrandProvider';
import {
  computeTimelineTotalDuration,
  formatTimecode,
  parseVideoTimelinePayload,
} from '../lib/video-editor-engine';
import type { StudioProject } from '../types/studio-projects';

function SlideLiveCanvasThumb({
  slide,
  aspectKey,
  maxWidth = 260,
}: {
  slide: StudioSlide;
  aspectKey: AspectRatioKey;
  maxWidth?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const paintRef = useRef<(() => void) | null>(null);
  const { tokens } = useOrganizationBrand();

  const resolvedAspect = slide.aspectRatio || aspectKey || '1:1';
  const dim = ASPECT_DIMENSIONS[resolvedAspect] || ASPECT_DIMENSIONS['1:1'];
  const fullW = slide.formatMeta?.customWidth && resolvedAspect === 'custom' ? slide.formatMeta.customWidth : dim.width;
  const fullH = slide.formatMeta?.customHeight && resolvedAspect === 'custom' ? slide.formatMeta.customHeight : dim.height;
  const scale = maxWidth / Math.max(1, fullW);
  const thumbW = Math.max(120, Math.round(fullW * scale));
  const thumbH = Math.max(90, Math.round(fullH * scale));

  const paint = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.clearRect(0, 0, thumbW, thumbH);
    ctx.scale(thumbW / Math.max(1, fullW), thumbH / Math.max(1, fullH));
    renderSlideToCanvas(ctx, slide, fullW, fullH, tokens, {
      onNeedRepaint: () => paintRef.current?.(),
    });
    ctx.restore();
  }, [slide, thumbW, thumbH, fullW, fullH, tokens]);

  useEffect(() => {
    paintRef.current = paint;
    paint();
  }, [paint]);

  return (
    <canvas
      ref={canvasRef}
      width={thumbW}
      height={thumbH}
      className="w-full h-auto block rounded-lg border border-border-subtle bg-black/40"
    />
  );
}

export interface StudioProjectMaterialsPreviewProps {
  project: StudioProject;
  isSimple: boolean;
  onEditCanvasSlide: () => void;
  onOpenVideoEditor: () => void;
  onOpenHubComposer?: () => void;
}

const GRAPHIC_ASPECTS = new Set<AspectRatioKey>(['a4', 'a3', 'panfleto', 'custom']);

export function StudioProjectMaterialsPreview({
  project,
  isSimple,
  onEditCanvasSlide,
  onOpenVideoEditor,
  onOpenHubComposer,
}: StudioProjectMaterialsPreviewProps) {
  const slides = useMemo(() => project.canvas_payload?.slides || [], [project.canvas_payload]);
  const [inspectSlide, setInspectSlide] = useState<StudioSlide | null>(null);

  const videoTimeline = useMemo(() => {
    if (!project.video_timeline_payload) return null;
    try {
      const parsed = parseVideoTimelinePayload(project.video_timeline_payload);
      return parsed.clips.length > 0 ? parsed : null;
    } catch {
      return null;
    }
  }, [project.video_timeline_payload]);

  const hubBlocks = useMemo(() => {
    const raw = project.hub_post_metadata as { blocks?: unknown[] } | null | undefined;
    return Array.isArray(raw?.blocks) ? raw.blocks : [];
  }, [project.hub_post_metadata]);

  const videoDurationSec = useMemo(
    () => (videoTimeline ? computeTimelineTotalDuration(videoTimeline.clips) : 0),
    [videoTimeline]
  );

  const aspectKey = (project.canvas_aspect_ratio || '1:1') as AspectRatioKey;
  const aspectInfo = ASPECT_DIMENSIONS[aspectKey] || ASPECT_DIMENSIONS['1:1'];
  const isGraphicCanvas = GRAPHIC_ASPECTS.has(aspectKey);
  const hasSlides = slides.length > 0;
  const hasAnyMaterial = hasSlides || Boolean(videoTimeline) || (!isSimple && hubBlocks.length > 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-bold text-fg text-xs sm:text-sm">
            Materiais criados neste projeto
          </h4>
          <p className="text-[11px] text-fg-muted">
            Tudo o que você criar ou finalizar no Designer aparece aqui para visualização da equipe antes da revisão final.
          </p>
        </div>
      </div>

      {!hasAnyMaterial ? (
        <div className="py-6 px-4 text-center rounded-xl border border-dashed border-border-subtle bg-app space-y-1">
          <p className="font-bold text-fg text-xs">
            Nenhum material criado ainda neste projeto.
          </p>
          <p className="text-[11px] text-fg-muted max-w-md mx-auto">
            Escolha <strong>Imagem</strong>, <strong>Gráfica</strong> ou <strong>Vídeo</strong> abaixo para criar — ao finalizar, o material ficará salvo aqui dentro.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Slides / Imagem / Material Gráfico */}
          {hasSlides && (
            <div className="p-3 rounded-xl border border-border-subtle bg-app space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="material-symbols-outlined text-[18px] text-[var(--accent-primary-text)] shrink-0">
                    {isGraphicCanvas ? 'description' : 'image'}
                  </span>
                  <div className="min-w-0">
                    <span className="font-bold text-fg block">
                      {isGraphicCanvas ? 'Material Gráfico' : 'Imagem / Arte Visual'} ({slides.length}{' '}
                      {slides.length === 1 ? 'tela' : 'telas'})
                    </span>
                    <span className="text-[11px] text-fg-muted">
                      Formato {aspectInfo.label}
                      {!isSimple ? ` • v${project.canvas_version}` : ''}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onEditCanvasSlide}
                  className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer flex items-center gap-1 shrink-0"
                >
                  <span className="material-symbols-outlined text-[15px]">edit</span>
                  <span>Editar no Designer</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {slides.map((slide, idx) => (
                  <button
                    key={slide.id}
                    type="button"
                    onClick={() => setInspectSlide(slide)}
                    className="group p-2 rounded-xl border border-border-subtle bg-elevated hover:border-accent-primary text-left transition-colors cursor-pointer space-y-1.5"
                    title="Clique para ampliar visualização"
                  >
                    <SlideLiveCanvasThumb slide={slide} aspectKey={aspectKey} maxWidth={240} />
                    <div className="flex items-center justify-between gap-1.5 px-0.5">
                      <span className="text-[11px] font-bold text-fg truncate">
                        {slide.title || `Tela ${idx + 1}`}
                      </span>
                      <span className="text-[10px] text-fg-muted shrink-0 group-hover:text-[var(--accent-primary-text)]">
                        Visualizar ↗
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Vídeo */}
          {videoTimeline && (
            <div className="p-3 rounded-xl border border-border-subtle bg-app flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-elevated border border-border-subtle flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[20px] text-[var(--accent-primary-text)]">
                    movie
                  </span>
                </div>
                <div className="min-w-0">
                  <span className="font-bold text-fg block">
                    Vídeo ({videoTimeline.aspectRatio} • {formatTimecode(videoDurationSec)})
                  </span>
                  <span className="text-[11px] text-fg-muted block truncate">
                    {videoTimeline.clips.length} clipe(s) • {videoTimeline.audioTracks.length} áudio(s) •{' '}
                    {videoTimeline.subtitles.length} legenda(s)
                    {!isSimple ? ` • Timeline v${project.video_timeline_version ?? 1}` : ''}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenVideoEditor}
                className="px-3 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer flex items-center gap-1 shrink-0"
              >
                <span className="material-symbols-outlined text-[15px]">play_circle</span>
                <span>Visualizar / Editar Vídeo</span>
              </button>
            </div>
          )}

          {/* HUB Post Blocks (Modo Complexo) */}
          {!isSimple && hubBlocks.length > 0 && onOpenHubComposer && (
            <div className="p-3 rounded-xl border border-border-subtle bg-app flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[18px] text-[var(--accent-secondary-text)]">
                  hub
                </span>
                <div>
                  <span className="font-bold text-fg block">
                    Rascunho do Compositor HUB ({hubBlocks.length} bloco(s))
                  </span>
                  <span className="text-[11px] text-fg-muted">
                    Estruturado para envio ao HUB /enviar
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenHubComposer}
                className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg hover:bg-surface-hover font-bold cursor-pointer"
              >
                Abrir Compositor
              </button>
            </div>
          )}
        </div>
      )}

      {/* Modal de visualização ampliada do slide dentro do próprio projeto */}
      {inspectSlide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Visualizar material"
          onClick={() => setInspectSlide(null)}
        >
          <div
            className="bg-surface border border-border-subtle rounded-2xl p-4 max-w-2xl w-full space-y-3 shadow-2xl text-fg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-border-subtle">
              <div>
                <h3 className="font-bold text-sm text-fg">
                  {inspectSlide.title || 'Visualização do material'}
                </h3>
                <p className="text-[11px] text-fg-muted">
                  Formato {aspectInfo.label} • {inspectSlide.layers.length} camada(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectSlide(null)}
                className="p-1.5 rounded-lg text-fg-muted hover:text-fg cursor-pointer"
                aria-label="Fechar visualização"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <div className="max-h-[65vh] overflow-auto flex items-center justify-center bg-app rounded-xl p-2 border border-border-subtle">
              <div className="w-full max-w-[440px]">
                <SlideLiveCanvasThumb slide={inspectSlide} aspectKey={aspectKey} maxWidth={440} />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setInspectSlide(null)}
                className="px-3 py-1.5 rounded-xl border border-border-subtle text-xs font-bold text-fg-secondary hover:text-fg cursor-pointer"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={() => {
                  setInspectSlide(null);
                  onEditCanvasSlide();
                }}
                className="px-3.5 py-1.5 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover text-xs font-bold cursor-pointer flex items-center gap-1"
              >
                <span className="material-symbols-outlined text-[15px]">edit</span>
                <span>Editar no Designer</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

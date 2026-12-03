// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useStudio } from './StudioContext';
import { useOrganizationBrand } from './OrganizationBrandProvider';
import { exportSlideToBlob } from '../lib/studio-exporter';
import { useStudioHostAdapter } from '../host-adapter';

interface FeedGridItem {
  id: string;
  title: string;
  status: 'draft' | 'published';
  thumbUrl?: string;
  isCurrent?: boolean;
}

interface StudioInstagramPreviewModalProps {
  open: boolean;
  onClose: () => void;
}

export function StudioInstagramPreviewModal({ open, onClose }: StudioInstagramPreviewModalProps) {
  const adapter = useStudioHostAdapter();
  const { slides, aspectRatio, orgSlug, scope, drafts } = useStudio();
  const { tokens } = useOrganizationBrand();

  const [mode, setMode] = useState<'feed' | 'reels'>('feed');
  const [gridCrop, setGridCrop] = useState<'1:1' | '4:5'>('4:5');
  const [gridFilter, setGridFilter] = useState<'all' | 'published' | 'draft'>('all');
  const [gridLayout, setGridLayout] = useState<'normal' | 'expanded' | 'hidden'>('normal');
  const [customOrderIds, setCustomOrderIds] = useState<string[]>([]);
  const [draggedTileId, setDraggedTileId] = useState<string | null>(null);
  const [projectItems, setProjectItems] = useState<FeedGridItem[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [personalProfile, setPersonalProfile] = useState<{ displayName?: string; username?: string; avatarUrl?: string } | null>(null);

  useEffect(() => {
    if (!open || scope !== 'personal') return;
    let active = true;
    adapter.auth
      .getPersonalProfile?.()
      .then((profile) => {
        if (!active || !profile) return;
        setPersonalProfile(profile);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [open, scope, adapter]);

  useEffect(() => {
    if (!open || scope !== 'org' || !tokens.themeId) {
      setProjectItems([]);
      return;
    }
    let active = true;
    adapter.projects
      .list?.(tokens.themeId)
      .then((res) => {
        if (!active || !res?.ok || !Array.isArray(res.projects)) return;
        setProjectItems(
          res.projects.slice(0, 12).map((p) => ({
            id: `proj:${p.id}`,
            title: p.title || 'Projeto',
            status: p.phase === 'aprovado' ? 'published' : 'draft',
            thumbUrl: (p as unknown as { thumbnailUrl?: string }).thumbnailUrl,
          }))
        );
      })
      .catch(() => {});
    return () => { active = false; };
  }, [open, scope, tokens.themeId, adapter]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      setPreviewUrls((prev) => {
        prev.forEach((u) => URL.revokeObjectURL(u));
        return [];
      });
      return;
    }

    let cancelled = false;
    const createdUrls: string[] = [];
    setLoading(true);
    setActiveIndex(0);

    (async () => {
      const reusableCanvas = document.createElement('canvas');
      for (let i = 0; i < slides.length; i++) {
        if (cancelled) break;
        const blob = await exportSlideToBlob(slides[i], aspectRatio, {
          format: 'webp',
          quality: 0.88,
          scale: 0.5,
          tokens,
          reusableCanvas,
        });
        if (blob && !cancelled) {
          createdUrls.push(URL.createObjectURL(blob));
        }
      }
      reusableCanvas.width = 0;
      reusableCanvas.height = 0;

      if (cancelled) {
        createdUrls.forEach((u) => URL.revokeObjectURL(u));
        return;
      }
      setPreviewUrls((prev) => {
        prev.forEach((u) => URL.revokeObjectURL(u));
        return createdUrls;
      });
      setLoading(false);
    })();

    return () => {
      cancelled = true;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [open, slides, aspectRatio, tokens]);

  const currentUrl = previewUrls[activeIndex] || previewUrls[0] || '';
  const coverUrl = previewUrls[0] || '';

  const baseFeedItems = useMemo<FeedGridItem[]>(() => {
    const items: FeedGridItem[] = [
      {
        id: 'current-art',
        title: 'Arte Atual',
        status: 'draft',
        thumbUrl: coverUrl || undefined,
        isCurrent: true,
      },
    ];
    for (const d of drafts) {
      const id = `draft:${d.draftId || d.id || d.slotIndex}`;
      items.push({
        id,
        title: d.title || 'Rascunho',
        status: d.draftStatus === 'published' ? 'published' : 'draft',
        thumbUrl: d.thumbnailDataUrl || undefined,
      });
    }
    for (const p of projectItems) {
      items.push(p);
    }
    return items;
  }, [coverUrl, drafts, projectItems]);

  const orderedFeedItems = useMemo(() => {
    const filtered = baseFeedItems.filter((item) => {
      if (item.isCurrent) return true;
      if (gridFilter === 'published') return item.status === 'published';
      if (gridFilter === 'draft') return item.status === 'draft';
      return true;
    });
    if (customOrderIds.length === 0) return filtered.slice(0, 9);
    const rank = new Map(customOrderIds.map((id, idx) => [id, idx]));
    return [...filtered]
      .sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999))
      .slice(0, 9);
  }, [baseFeedItems, gridFilter, customOrderIds]);

  if (!open) return null;

  const effectiveHandle = scope === 'personal'
    ? (personalProfile?.username ? `@${personalProfile.username}` : '@criativo')
    : `@${(orgSlug || tokens.themeId || 'organizacao').toLowerCase()}`;
  const avatarLabel = scope === 'personal'
    ? ((personalProfile?.displayName || personalProfile?.username || 'EU').slice(0, 2).toUpperCase())
    : tokens.displayName.slice(0, 2).toUpperCase();

  const reorderTile = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    const ids = orderedFeedItems.map((it) => it.id);
    const fromIdx = ids.indexOf(fromId);
    const toIdx = ids.indexOf(toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...ids];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setCustomOrderIds(next);
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-3 sm:p-5 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Simulador de Feed e Reels do Instagram"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-3xl border border-border-subtle bg-surface p-4 sm:p-5 text-fg shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabeçalho */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-[#FFCC00]">
              <span className="material-symbols-outlined text-[18px]">smartphone</span>
            </span>
            <div>
              <h2 className="text-sm font-black uppercase tracking-wider text-fg">
                Simulador Instagram &amp; Reels
              </h2>
              <p className="text-[11px] text-fg-muted">
                Confira o recorte na grade 3×3 do perfil e a zona segura dos botões sobre o post.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 rounded-xl border border-border-subtle bg-elevated p-1 text-xs">
              <button
                type="button"
                onClick={() => setMode('feed')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors cursor-pointer ${
                  mode === 'feed' ? 'bg-[#FFCC00] text-black' : 'text-fg-muted hover:text-fg'
                }`}
              >
                Feed 3×3 &amp; Swipe
              </button>
              <button
                type="button"
                onClick={() => setMode('reels')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-colors cursor-pointer ${
                  mode === 'reels' ? 'bg-[#FFCC00] text-black' : 'text-fg-muted hover:text-fg'
                }`}
              >
                Reels / Story
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar simulador"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-border-subtle bg-elevated text-fg-muted hover:text-fg cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
        </div>

        {loading && previewUrls.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-fg-muted text-xs">
            <span className="material-symbols-outlined animate-spin text-[24px] text-[#FFCC00]">progress_activity</span>
            <span>Renderizando slides em alta fidelidade...</span>
          </div>
        ) : mode === 'feed' ? (
          <div className="flex flex-col md:flex-row gap-6 items-start">
            {/* Carrossel Swipe do Feed */}
            {gridLayout !== 'expanded' && (
              <div className="w-full md:flex-1 min-w-0 flex flex-col items-center gap-2">
                <div className="w-full max-w-[340px] mx-auto rounded-2xl border border-border-subtle bg-elevated overflow-hidden shadow-lg">
                  {/* Topo do Post */}
                  <div className="flex items-center justify-between px-3 py-2 border-b border-border-subtle">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-black text-black shrink-0"
                        style={{ backgroundColor: tokens.primaryColor || '#FFCC00' }}
                      >
                        {avatarLabel}
                      </span>
                      <span className="text-[11px] font-bold truncate">{effectiveHandle}</span>
                    </div>
                    <span className="text-[10px] font-mono text-fg-muted">
                      {activeIndex + 1}/{Math.max(1, previewUrls.length)}
                    </span>
                  </div>

                  {/* Área da Imagem */}
                  <div className="relative bg-black flex items-center justify-center">
                    {currentUrl && (
                      <img
                        src={currentUrl}
                        alt={`Slide ${activeIndex + 1}`}
                        className="w-full max-h-[360px] object-contain"
                      />
                    )}
                    {previewUrls.length > 1 && (
                      <>
                        <button
                          type="button"
                          aria-label="Slide anterior"
                          disabled={activeIndex === 0}
                          onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                          className="absolute left-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/65 text-white flex items-center justify-center disabled:opacity-30 cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[16px]">chevron_left</span>
                        </button>
                        <button
                          type="button"
                          aria-label="Próximo slide"
                          disabled={activeIndex >= previewUrls.length - 1}
                          onClick={() => setActiveIndex((i) => Math.min(previewUrls.length - 1, i + 1))}
                          className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-black/65 text-white flex items-center justify-center disabled:opacity-30 cursor-pointer"
                        >
                          <span className="material-symbols-outlined text-[16px]">chevron_right</span>
                        </button>
                      </>
                    )}
                  </div>

                  {/* Ações + Bolinhas */}
                  <div className="px-3 py-2 flex items-center justify-between border-t border-border-subtle">
                    <div className="flex items-center gap-2.5 text-fg-secondary">
                      <span className="material-symbols-outlined text-[18px]">favorite</span>
                      <span className="material-symbols-outlined text-[18px]">chat_bubble</span>
                      <span className="material-symbols-outlined text-[18px]">send</span>
                    </div>
                    {previewUrls.length > 1 && (
                      <div className="flex items-center gap-1">
                        {previewUrls.map((_, idx) => (
                          <button
                            key={idx}
                            type="button"
                            aria-label={`Ir para slide ${idx + 1}`}
                            onClick={() => setActiveIndex(idx)}
                            className={`h-1.5 rounded-full transition-all cursor-pointer ${
                              idx === activeIndex ? 'w-3 bg-[#FFCC00]' : 'w-1.5 bg-fg-muted/40'
                            }`}
                          />
                        ))}
                      </div>
                    )}
                    <span className="material-symbols-outlined text-[18px] text-fg-secondary">bookmark</span>
                  </div>
                </div>
                {gridLayout === 'hidden' && (
                  <button
                    type="button"
                    onClick={() => setGridLayout('normal')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border-subtle bg-elevated text-xs font-bold text-fg-secondary hover:text-fg cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px]">grid_view</span>
                    <span>Mostrar Grade 3×3</span>
                  </button>
                )}
              </div>
            )}

            {/* Grade 3x3 Real do Perfil */}
            {gridLayout !== 'hidden' && (
              <div className={`w-full min-w-0 space-y-2.5 ${gridLayout === 'expanded' ? 'max-w-2xl mx-auto' : 'md:flex-1'}`}>
                <div className={`flex flex-wrap items-center justify-between gap-2 ${gridLayout === 'expanded' ? '' : 'max-w-[340px] mx-auto md:mx-0'}`}>
                  <span className="text-[11px] font-black uppercase tracking-wider text-fg-muted">
                    Grade 3×3 Real ({gridCrop})
                  </span>
                  <div className="flex items-center gap-1">
                    <div className="flex items-center gap-0.5 rounded-lg border border-border-subtle bg-elevated p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setGridCrop('4:5')}
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                          gridCrop === '4:5' ? 'bg-[#FFCC00] text-black' : 'text-fg-muted'
                        }`}
                      >
                        4:5
                      </button>
                      <button
                        type="button"
                        onClick={() => setGridCrop('1:1')}
                        className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                          gridCrop === '1:1' ? 'bg-[#FFCC00] text-black' : 'text-fg-muted'
                        }`}
                      >
                        1:1
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setGridLayout((l) => (l === 'expanded' ? 'normal' : 'expanded'))}
                      className="px-2 py-1 rounded-lg border border-border-subtle bg-elevated text-[10px] font-bold text-fg-secondary hover:text-fg cursor-pointer"
                      title={gridLayout === 'expanded' ? 'Recolher grade' : 'Expandir grade'}
                    >
                      {gridLayout === 'expanded' ? 'Recolher Grade' : 'Expandir Grade'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setGridLayout('hidden')}
                      className="px-2 py-1 rounded-lg border border-border-subtle bg-elevated text-[10px] font-bold text-fg-secondary hover:text-fg cursor-pointer"
                      title="Ocultar grade"
                    >
                      Ocultar Grade
                    </button>
                  </div>
                </div>

                {/* Filtro rápido: Todos / Publicados / Rascunhos */}
                <div className={`flex items-center gap-1 ${gridLayout === 'expanded' ? '' : 'max-w-[340px] mx-auto md:mx-0'}`}>
                  {(
                    [
                      { id: 'all', label: 'Todos' },
                      { id: 'published', label: 'Publicados' },
                      { id: 'draft', label: 'Rascunhos' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setGridFilter(f.id)}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border cursor-pointer ${
                        gridFilter === f.id
                          ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                          : 'bg-elevated text-fg-muted border-border-subtle hover:text-fg'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className={`grid grid-cols-3 gap-1.5 rounded-2xl border border-border-subtle bg-elevated p-1.5 w-full ${gridLayout === 'expanded' ? '' : 'max-w-[340px] mx-auto md:mx-0'}`}>
                  {orderedFeedItems.map((item) => (
                    <div
                      key={item.id}
                      draggable
                      onDragStart={() => setDraggedTileId(item.id)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (draggedTileId) reorderTile(draggedTileId, item.id);
                        setDraggedTileId(null);
                      }}
                      onDragEnd={() => setDraggedTileId(null)}
                      className={`group relative overflow-hidden rounded-lg bg-surface-hover/80 border cursor-grab active:cursor-grabbing ${
                        item.isCurrent ? 'ring-2 ring-[#FFCC00] border-[#FFCC00]' : 'border-border-subtle/60'
                      } ${gridCrop === '1:1' ? 'aspect-square' : 'aspect-[4/5]'}`}
                      title={`${item.title} (arraste para reordenar)`}
                    >
                      {item.thumbUrl ? (
                        <img
                          src={item.thumbUrl}
                          alt={item.title}
                          className="w-full h-full object-cover pointer-events-none"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center p-1.5 text-center">
                          <span className="material-symbols-outlined text-[18px] text-fg-muted/60">image</span>
                          <span className="text-[9px] font-semibold text-fg-muted line-clamp-2 mt-0.5">{item.title}</span>
                        </div>
                      )}
                      <span
                        className={`absolute bottom-1 left-1 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-tight ${
                          item.status === 'published'
                            ? 'bg-emerald-500/85 text-white'
                            : 'bg-black/75 text-[#FFCC00]'
                        }`}
                      >
                        {item.status === 'published' ? 'Publicado' : 'Rascunho'}
                      </span>
                      {item.isCurrent && previewUrls.length > 1 && (
                        <span className="material-symbols-outlined absolute top-1 right-1 text-[14px] text-white drop-shadow">
                          filter_none
                        </span>
                      )}
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-fg-muted">
                  Arraste os cards na grade para simular a ordem do perfil. Publicações e rascunhos reais do escopo atual.
                </p>
              </div>
            )}
          </div>
        ) : (
          /* Modo 2: Overlay Realista de Reels / Story */
          <div className="flex flex-col items-center gap-3">
            <div className="relative w-[240px] sm:w-[270px] aspect-[9/16] rounded-[28px] border-4 border-border-subtle bg-black overflow-hidden shadow-2xl">
              {currentUrl && (
                <img
                  src={currentUrl}
                  alt={`Preview Reels Slide ${activeIndex + 1}`}
                  className="w-full h-full object-contain"
                />
              )}

              {/* Barra superior de Stories/Reels */}
              <div className="pointer-events-none absolute inset-x-3 top-2.5 flex flex-col gap-2">
                <div className="flex gap-1">
                  {previewUrls.map((_, idx) => (
                    <div
                      key={idx}
                      className={`h-0.5 flex-1 rounded-full ${
                        idx <= activeIndex ? 'bg-white' : 'bg-white/30'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex items-center justify-between text-white drop-shadow">
                  <span className="text-[11px] font-bold">Reels</span>
                  <span className="material-symbols-outlined text-[18px]">photo_camera</span>
                </div>
              </div>

              {/* Pilha lateral direita realista (Curtir / Comentar / Enviar / Áudio) */}
              <div className="pointer-events-none absolute right-2.5 bottom-14 flex flex-col items-center gap-3 text-white drop-shadow">
                <div className="flex flex-col items-center">
                  <span className="material-symbols-outlined text-[20px]">favorite</span>
                  <span className="text-[9px] font-bold">1,2k</span>
                </div>
                <div className="flex flex-col items-center">
                  <span className="material-symbols-outlined text-[20px]">chat_bubble</span>
                  <span className="text-[9px] font-bold">48</span>
                </div>
                <div className="flex flex-col items-center">
                  <span className="material-symbols-outlined text-[20px]">send</span>
                </div>
                <span className="material-symbols-outlined text-[18px]">more_vert</span>
                <div className="w-6 h-6 rounded-md border border-white/70 bg-black/60 flex items-center justify-center">
                  <span className="material-symbols-outlined text-[13px]">music_note</span>
                </div>
              </div>

              {/* Rodapé esquerdo realista (Avatar + @org + legenda) */}
              <div className="pointer-events-none absolute left-3 right-12 bottom-3 space-y-1 text-white drop-shadow">
                <div className="flex items-center gap-1.5">
                  <span
                    className="w-6 h-6 rounded-full flex items-center justify-center text-[9px] font-black text-black"
                    style={{ backgroundColor: tokens.primaryColor || '#FFCC00' }}
                  >
                    {avatarLabel}
                  </span>
                  <span className="text-[11px] font-bold truncate">{effectiveHandle}</span>
                </div>
                <p className="text-[10px] text-white/90 line-clamp-2 leading-tight">
                  Confira se títulos, fórmulas LaTeX e selos ficam livres da área inferior e lateral.
                </p>
              </div>
            </div>

            {previewUrls.length > 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={activeIndex === 0}
                  onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                  className="px-2.5 py-1 rounded-lg border border-border-subtle bg-elevated text-xs font-bold disabled:opacity-40 cursor-pointer"
                >
                  Anterior
                </button>
                <span className="text-xs font-mono text-fg-muted">
                  Tela {activeIndex + 1} de {previewUrls.length}
                </span>
                <button
                  type="button"
                  disabled={activeIndex >= previewUrls.length - 1}
                  onClick={() => setActiveIndex((i) => Math.min(previewUrls.length - 1, i + 1))}
                  className="px-2.5 py-1 rounded-lg border border-border-subtle bg-elevated text-xs font-bold disabled:opacity-40 cursor-pointer"
                >
                  Próximo
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

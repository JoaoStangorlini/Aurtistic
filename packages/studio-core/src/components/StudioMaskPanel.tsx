// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState, useRef, useEffect } from 'react';
import { useStudio } from './StudioContext';
import { useOptionalStudioHostAdapter } from '../host-adapter';
import { StudioLiveSlider } from './StudioLiveSlider';
import { StudioHelpTooltip } from './StudioHelpTooltip';
import type {
  StudioImageLayer,
  StudioMaskItem,
  StudioMaskOperation,
  StudioMaskPresetConfig,
  StudioMaskSourceKind,
} from './types';
import {
  extractBoardOrNotebookWriting2D,
  loadImageElement,
  removeSolidBackground2D,
} from '../lib/background-removal';
import {
  createMaskThumbnail,
  persistMaskBlobToVault,
  runSmartSegmentation,
} from '../lib/smart-segmentation';

type MaskSubTab = 'shapes' | 'gradient' | 'brush' | 'removeBg';

const MASK_SUBTABS: { id: MaskSubTab; label: string; icon: string; helpKey: string }[] = [
  { id: 'shapes', label: 'Formas', icon: 'shapes', helpKey: 'masks.shapes' },
  { id: 'gradient', label: 'Gradiente', icon: 'gradient', helpKey: 'masks.gradient' },
  { id: 'brush', label: 'Pincel', icon: 'brush', helpKey: 'masks.brush' },
  { id: 'removeBg', label: 'Remover Fundo', icon: 'auto_fix_high', helpKey: 'masks.removeBg' },
];

const SHAPE_PRESETS: { id: StudioMaskPresetConfig['shape']; label: string; icon: string }[] = [
  { id: 'none', label: 'Nenhuma', icon: 'block' },
  { id: 'circle', label: 'Círculo', icon: 'circle' },
  { id: 'oval', label: 'Oval', icon: 'egg' },
  { id: 'rounded', label: 'Arredond.', icon: 'rounded_corner' },
  { id: 'hexagon', label: 'Hexágono', icon: 'hexagon' },
  { id: 'star', label: 'Estrela', icon: 'star' },
  { id: 'arch', label: 'Arco', icon: 'door_front' },
];

export function StudioMaskPanel() {
  const {
    activeSlide,
    selectedLayer,
    updateLayer,
    setMaskModalLayerId,
    setMaskModalMaskId,
    duplicateLayerWithMaskOnTop,
    commitHistorySnapshot,
    slides,
  } = useStudio();
  const adapter = useOptionalStudioHostAdapter();

  const [subTab, setSubTab] = useState<MaskSubTab>('shapes');
  const [focusedMaskSlider, setFocusedMaskSlider] = useState<string | null>(null);
  const [tolerance, setTolerance] = useState(38);
  const [bgFeather, setBgFeather] = useState(14);
  const [sampleMode, setSampleMode] = useState<'edges' | 'corners'>('edges');
  const [boardMode, setBoardMode] = useState<'dark-board' | 'light-paper'>('dark-board');
  const [boardThreshold, setBoardThreshold] = useState(128);
  const [boardContrast, setBoardContrast] = useState(1.8);
  const [processing, setProcessing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Pilha de Máscaras Estilo Lightroom
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const [selectedMaskId, setSelectedMaskId] = useState<string | null>(null);
  const [editingMaskNameId, setEditingMaskNameId] = useState<string | null>(null);
  const [editingMaskNameVal, setEditingMaskNameVal] = useState('');
  const [segProgress, setSegProgress] = useState<{ pct: number; stage: string } | null>(null);
  const segAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!addMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setAddMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAddMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [addMenuOpen]);

  const selectedImage =
    selectedLayer?.type === 'image'
      ? (selectedLayer as StudioImageLayer)
      : (activeSlide.layers.find((l) => l.type === 'image') as StudioImageLayer | undefined) || null;

  if (!selectedImage) {
    return (
      <div className="p-4 rounded-xl border border-dashed border-border-subtle text-center text-xs text-fg-muted">
        Adicione ou selecione uma imagem no palco para aplicar máscaras, gradientes ou remover o fundo.
      </div>
    );
  }

  const preset: StudioMaskPresetConfig = selectedImage.maskPreset || {
    shape: 'none',
    feather: 0,
    invert: false,
    angle: 180,
    position: 50,
  };

  const updatePreset = (patch: Partial<StudioMaskPresetConfig>) => {
    updateLayer(selectedImage.id, {
      maskPreset: { ...preset, ...patch },
    });
  };

  const maskStack: StudioMaskItem[] = Array.isArray(selectedImage.masks) ? selectedImage.masks : [];
  const activeMaskItem = maskStack.find((m) => m.id === selectedMaskId) || null;

  const updateMaskStack = (nextMasks: StudioMaskItem[]) => {
    updateLayer(selectedImage.id, { masks: nextMasks });
  };

  const updateMaskItem = (maskId: string, patch: Partial<StudioMaskItem>) => {
    updateMaskStack(maskStack.map((m) => (m.id === maskId ? { ...m, ...patch } : m)));
  };

  const handleAddMaskSource = async (kind: StudioMaskSourceKind) => {
    setAddMenuOpen(false);
    const nextNum = maskStack.length + 1;
    const newId = `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    if (kind === 'brush' || kind === 'smart-brush') {
      const item: StudioMaskItem = {
        id: newId,
        name: `Máscara ${nextNum}`,
        kind,
        operation: maskStack.length === 0 ? 'add' : 'add',
        visible: true,
        inverted: false,
        feather: kind === 'smart-brush' ? 2 : 0,
      };
      commitHistorySnapshot(slides);
      updateMaskStack([...maskStack, item]);
      setSelectedMaskId(newId);
      setMaskModalMaskId(newId);
      setMaskModalLayerId(selectedImage.id);
      return;
    }

    if (kind === 'linear-gradient' || kind === 'radial-gradient') {
      const item: StudioMaskItem = {
        id: newId,
        name: `Máscara ${nextNum}`,
        kind,
        operation: 'add',
        visible: true,
        inverted: false,
        feather: 20,
        angle: 180,
        position: kind === 'linear-gradient' ? 50 : 55,
      };
      commitHistorySnapshot(slides);
      updateMaskStack([...maskStack, item]);
      setSelectedMaskId(newId);
      return;
    }

    // Assunto ou Fundo via IA local (@imgly/background-removal)
    segAbortRef.current?.abort();
    const ctrl = new AbortController();
    segAbortRef.current = ctrl;
    setProcessing(true);
    setStatusMsg(null);
    setSegProgress({ pct: 2, stage: 'Iniciando segmentação...' });

    try {
      const src = selectedImage.resolvedUrl || selectedImage.src;
      const res = await runSmartSegmentation(src, {
        target: kind === 'background' ? 'background' : 'subject',
        signal: ctrl.signal,
        onProgress: (pct, stage) => setSegProgress({ pct, stage }),
      });
      if (!res.ok) {
        if (!res.aborted) setStatusMsg(res.error);
        return;
      }

      const [thumb, persisted] = await Promise.all([
        createMaskThumbnail(res.maskBlob),
        persistMaskBlobToVault({
          maskId: newId,
          maskBlob: res.maskBlob,
          fallbackDataUrl: res.maskDataUrl,
          organizationId: selectedImage.vaultRef?.organizationId || undefined,
          adapter,
        }),
      ]);

      const item: StudioMaskItem = {
        id: newId,
        name: `Máscara ${nextNum}`,
        kind,
        operation: 'add',
        visible: true,
        inverted: false,
        feather: 0,
        assetId: persisted.assetId,
        vaultRelativePath: persisted.vaultRelativePath,
        resolvedUrl: persisted.resolvedUrl,
        localMaskDataUrl: persisted.localMaskDataUrl,
        thumbnailUrl: thumb,
      };
      commitHistorySnapshot(slides);
      updateMaskStack([...maskStack, item]);
      setSelectedMaskId(newId);
      setStatusMsg(
        res.usedFallback
          ? 'Segmentação aplicada via fallback local 2D.'
          : `${kind === 'background' ? 'Fundo' : 'Assunto'} segmentado com sucesso!`
      );
    } finally {
      setProcessing(false);
      setSegProgress(null);
      segAbortRef.current = null;
    }
  };

  const handleRunSolidBgRemoval = async () => {
    setProcessing(true);
    setStatusMsg(null);
    try {
      const src = selectedImage.resolvedUrl || selectedImage.src;
      const img = await loadImageElement(src);
      const res = removeSolidBackground2D(img, { tolerance, feather: bgFeather, sampleMode });
      if (!res.ok) {
        setStatusMsg(res.error);
      } else {
        commitHistorySnapshot(slides);
        updateLayer(selectedImage.id, {
          maskDataUrl: res.maskDataUrl,
          filters: {
            ...(selectedImage.filters || {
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
            isCutoutMask: true,
            targetMaskAreaOnly: false,
          },
        });
        setStatusMsg('Fundo sólido removido! Você pode refinar pelo Pincel de Máscara.');
      }
    } catch (err) {
      setStatusMsg((err as Error).message || 'Erro ao processar imagem.');
    } finally {
      setProcessing(false);
    }
  };

  const handleRunBoardExtraction = async () => {
    setProcessing(true);
    setStatusMsg(null);
    try {
      const src = selectedImage.resolvedUrl || selectedImage.src;
      const img = await loadImageElement(src);
      const res = extractBoardOrNotebookWriting2D(img, {
        mode: boardMode,
        threshold: boardThreshold,
        contrast: boardContrast,
      });
      if (!res.ok) {
        setStatusMsg(res.error);
      } else {
        commitHistorySnapshot(slides);
        updateLayer(selectedImage.id, {
          maskDataUrl: res.maskDataUrl,
          filters: {
            ...(selectedImage.filters || {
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
            isCutoutMask: true,
            targetMaskAreaOnly: false,
          },
        });
        setStatusMsg('Escrita extraída com fundo transparente!');
      }
    } catch (err) {
      setStatusMsg((err as Error).message || 'Erro ao extrair escrita.');
    } finally {
      setProcessing(false);
    }
  };

  const activeMeta = MASK_SUBTABS.find((t) => t.id === subTab)!;

  return (
    <div className="space-y-3 text-fg text-xs">
      {/* Pilha de Máscaras Estilo Lightroom */}
      <div className="p-2.5 rounded-2xl bg-surface-hover/40 border border-border-subtle space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-fg-muted">
            Máscaras ({maskStack.length})
          </span>
          <div className="relative" ref={addMenuRef}>
            <button
              type="button"
              disabled={processing}
              onClick={() => setAddMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-[#FFCC00] text-black font-bold text-[11px] hover:bg-[#FFD633] disabled:opacity-50 cursor-pointer"
            >
              <span className="material-symbols-outlined text-[14px]">add</span>
              <span>Nova Máscara</span>
            </button>
            {addMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-48 z-30 rounded-2xl bg-surface border border-border-subtle shadow-xl p-1.5 space-y-0.5">
                {(
                  [
                    { kind: 'subject', label: 'Selecionar Assunto', icon: 'person_search' },
                    { kind: 'background', label: 'Selecionar Fundo', icon: 'wallpaper' },
                    { kind: 'smart-brush', label: 'Pincel Inteligente', icon: 'auto_fix_high' },
                    { kind: 'brush', label: 'Pincel Manual', icon: 'brush' },
                    { kind: 'linear-gradient', label: 'Gradiente Linear', icon: 'gradient' },
                    { kind: 'radial-gradient', label: 'Gradiente Radial', icon: 'vignette' },
                  ] as { kind: StudioMaskSourceKind; label: string; icon: string }[]
                ).map((opt) => (
                  <button
                    key={opt.kind}
                    type="button"
                    onClick={() => handleAddMaskSource(opt.kind)}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-left text-[11px] font-semibold text-fg hover:bg-surface-hover cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[15px] text-fg-secondary">{opt.icon}</span>
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {segProgress && (
          <div className="p-2 rounded-xl bg-surface border border-border-subtle space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-semibold text-fg-secondary">
              <span className="truncate">{segProgress.stage}</span>
              <span className="font-mono">{segProgress.pct}%</span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-surface-hover overflow-hidden">
              <div
                className="h-full bg-[#FFCC00] transition-all duration-150"
                style={{ width: `${segProgress.pct}%` }}
              />
            </div>
            <button
              type="button"
              onClick={() => segAbortRef.current?.abort()}
              className="text-[10px] font-bold text-red-400 hover:underline cursor-pointer"
            >
              Cancelar segmentação
            </button>
          </div>
        )}

        {maskStack.length > 0 && (
          <div className="space-y-1.5">
            {maskStack.map((item, idx) => {
              const isSelected = selectedMaskId === item.id;
              return (
                <div
                  key={item.id}
                  onClick={() => setSelectedMaskId(item.id)}
                  className={`p-1.5 rounded-xl border flex items-center gap-2 transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-surface border-[#FFCC00]'
                      : 'bg-surface/70 border-border-subtle hover:border-border-strong'
                  }`}
                >
                  {/* Miniatura */}
                  <div className="w-8 h-8 rounded-lg overflow-hidden bg-black/70 border border-border-subtle shrink-0 flex items-center justify-center">
                    {item.thumbnailUrl ? (
                      <img src={item.thumbnailUrl} alt={item.name} className="w-full h-full object-cover" />
                    ) : (
                      <span className="material-symbols-outlined text-[15px] text-fg-muted">
                        {item.kind === 'linear-gradient'
                          ? 'gradient'
                          : item.kind === 'radial-gradient'
                          ? 'vignette'
                          : item.kind === 'smart-brush'
                          ? 'auto_fix_high'
                          : 'brush'}
                      </span>
                    )}
                  </div>

                  {/* Nome + Tipo */}
                  <div className="min-w-0 flex-1">
                    {editingMaskNameId === item.id ? (
                      <input
                        type="text"
                        value={editingMaskNameVal}
                        autoFocus
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setEditingMaskNameVal(e.target.value)}
                        onBlur={() => {
                          if (editingMaskNameVal.trim()) {
                            updateMaskItem(item.id, { name: editingMaskNameVal.trim() });
                          }
                          setEditingMaskNameId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            if (editingMaskNameVal.trim()) {
                              updateMaskItem(item.id, { name: editingMaskNameVal.trim() });
                            }
                            setEditingMaskNameId(null);
                          } else if (e.key === 'Escape') {
                            setEditingMaskNameId(null);
                          }
                        }}
                        className="w-full px-1 py-0.5 text-[11px] font-bold bg-surface-hover rounded border border-[#FFCC00] outline-none"
                      />
                    ) : (
                      <div
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setEditingMaskNameId(item.id);
                          setEditingMaskNameVal(item.name);
                        }}
                        className="text-[11px] font-bold truncate"
                        title="Duplo clique para renomear"
                      >
                        {item.name}
                      </div>
                    )}
                    <div className="flex items-center gap-1 mt-0.5">
                      {idx > 0 && (
                        <div className="inline-flex rounded-md bg-surface-hover p-0.5 gap-0.5" onClick={(e) => e.stopPropagation()}>
                          {(
                            [
                              { op: 'add', label: '+' },
                              { op: 'subtract', label: '-' },
                              { op: 'intersect', label: '∩' },
                            ] as { op: StudioMaskOperation; label: string }[]
                          ).map((b) => (
                            <button
                              key={b.op}
                              type="button"
                              onClick={() => updateMaskItem(item.id, { operation: b.op })}
                              className={`px-1.5 py-0 rounded text-[10px] font-black cursor-pointer ${
                                item.operation === b.op
                                  ? 'bg-[#FFCC00] text-black'
                                  : 'text-fg-muted hover:text-fg'
                              }`}
                              title={b.op === 'add' ? 'Adicionar (+)' : b.op === 'subtract' ? 'Subtrair (-)' : 'Interseção (∩)'}
                            >
                              {b.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Ações rápidas */}
                  <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                    {(item.kind === 'brush' || item.kind === 'smart-brush' || item.kind === 'subject' || item.kind === 'background') && (
                      <button
                        type="button"
                        onClick={() => {
                          setMaskModalMaskId(item.id);
                          setMaskModalLayerId(selectedImage.id);
                        }}
                        className="p-1 rounded-lg text-fg-secondary hover:text-fg hover:bg-surface-hover cursor-pointer"
                        title="Editar no pincel"
                      >
                        <span className="material-symbols-outlined text-[14px]">edit</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => updateMaskItem(item.id, { inverted: !item.inverted })}
                      className={`p-1 rounded-lg cursor-pointer ${
                        item.inverted ? 'text-[#FFCC00] bg-[#FFCC00]/15' : 'text-fg-secondary hover:text-fg hover:bg-surface-hover'
                      }`}
                      title="Inverter máscara"
                    >
                      <span className="material-symbols-outlined text-[14px]">invert_colors</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => updateMaskItem(item.id, { visible: !item.visible })}
                      className="p-1 rounded-lg text-fg-secondary hover:text-fg hover:bg-surface-hover cursor-pointer"
                      title={item.visible ? 'Ocultar' : 'Mostrar'}
                    >
                      <span className="material-symbols-outlined text-[14px]">
                        {item.visible ? 'visibility' : 'visibility_off'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        commitHistorySnapshot(slides);
                        updateMaskStack(maskStack.filter((m) => m.id !== item.id));
                        if (selectedMaskId === item.id) setSelectedMaskId(null);
                      }}
                      className="p-1 rounded-lg text-fg-muted hover:text-red-400 hover:bg-surface-hover cursor-pointer"
                      title="Remover máscara"
                    >
                      <span className="material-symbols-outlined text-[14px]">delete</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {activeMaskItem && (activeMaskItem.kind === 'linear-gradient' || activeMaskItem.kind === 'radial-gradient') && (
          <div className="p-2 rounded-xl bg-surface border border-border-subtle space-y-2">
            {activeMaskItem.kind === 'linear-gradient' && (
              <StudioLiveSlider
                id={`stack-grad-angle-${activeMaskItem.id}`}
                label="Ângulo"
                value={activeMaskItem.angle ?? 180}
                min={0}
                max={360}
                unit="°"
                onChange={(val) => updateMaskItem(activeMaskItem.id, { angle: val })}
              />
            )}
            <StudioLiveSlider
              id={`stack-grad-pos-${activeMaskItem.id}`}
              label="Posição"
              value={activeMaskItem.position ?? 50}
              min={10}
              max={90}
              unit="%"
              onChange={(val) => updateMaskItem(activeMaskItem.id, { position: val })}
            />
            <StudioLiveSlider
              id={`stack-grad-feather-${activeMaskItem.id}`}
              label="Difusão"
              value={activeMaskItem.feather ?? 20}
              min={0}
              max={80}
              unit="px"
              onChange={(val) => updateMaskItem(activeMaskItem.id, { feather: val })}
            />
          </div>
        )}
      </div>

      {/* 4 Subperfis Enxutos (sticky no topo ao rolar) */}
      <div className="sticky top-0 z-10 bg-surface/95 backdrop-blur-md pt-0.5 pb-1 -mx-1 px-1 flex items-center gap-1 overflow-x-auto no-scrollbar [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {MASK_SUBTABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setSubTab(t.id);
              setFocusedMaskSlider(null);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold whitespace-nowrap transition-all cursor-pointer shrink-0 ${
              subTab === t.id
                ? 'bg-[#FFCC00] text-black shadow-xs'
                : 'bg-surface-hover/60 text-fg-secondary hover:text-fg border border-border-subtle'
            }`}
          >
            <span className="material-symbols-outlined text-[14px]">{t.icon}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      <div className="p-3 rounded-2xl bg-surface-hover/40 border border-border-subtle space-y-3">
        <div className="flex items-center justify-between border-b border-border-subtle pb-1.5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-fg-muted flex items-center gap-1.5">
            <span>{activeMeta.label}</span>
            <StudioHelpTooltip helpKey={activeMeta.helpKey} />
          </span>
          <span className="text-[10px] text-fg-muted truncate max-w-[140px]">{selectedImage.name}</span>
        </div>

        {/* 1. Formas */}
        {subTab === 'shapes' && (
          <div className="space-y-2">
            <div className="grid grid-cols-4 gap-1.5">
              {SHAPE_PRESETS.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => updatePreset({ shape: sp.id })}
                  className={`p-1.5 rounded-xl border flex flex-col items-center gap-1 text-[10px] font-bold cursor-pointer transition-all ${
                    preset.shape === sp.id
                      ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                      : 'bg-surface border-border-subtle text-fg-secondary hover:text-fg'
                  }`}
                >
                  <span className="material-symbols-outlined text-[16px]">{sp.icon}</span>
                  <span className="truncate max-w-full">{sp.label}</span>
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setFocusedMaskSlider((k) => (k === 'shape-feather' ? null : 'shape-feather'))}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] font-bold border whitespace-nowrap cursor-pointer shrink-0 ${
                  focusedMaskSlider === 'shape-feather'
                    ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                    : 'bg-surface text-fg-secondary border-border-subtle hover:border-[#FFCC00]/50'
                }`}
              >
                <span>Suavidade</span>
                <span className="font-mono text-[10px] opacity-80">{preset.feather || 0}px</span>
              </button>
              <button
                type="button"
                onClick={() => updatePreset({ invert: !preset.invert })}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border whitespace-nowrap cursor-pointer shrink-0 ${
                  preset.invert
                    ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                    : 'bg-surface text-fg-secondary border-border-subtle'
                }`}
              >
                <span>Inverter</span>
              </button>
            </div>
            {focusedMaskSlider === 'shape-feather' && (
              <div className="p-2 rounded-xl bg-surface border border-border-subtle">
                <StudioLiveSlider
                  id="mask-shape-feather"
                  label="Suavidade (Feather)"
                  value={preset.feather || 0}
                  min={0}
                  max={80}
                  unit="px"
                  onChange={(val) => updatePreset({ feather: val })}
                />
              </div>
            )}
          </div>
        )}

        {/* 2. Gradiente */}
        {subTab === 'gradient' && (
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => updatePreset({ shape: 'linear-fade' })}
                className={`py-1.5 rounded-xl border font-bold text-[11px] cursor-pointer ${
                  preset.shape === 'linear-fade'
                    ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                    : 'bg-surface border-border-subtle text-fg-secondary'
                }`}
              >
                Fade Linear
              </button>
              <button
                type="button"
                onClick={() => updatePreset({ shape: 'radial-fade' })}
                className={`py-1.5 rounded-xl border font-bold text-[11px] cursor-pointer ${
                  preset.shape === 'radial-fade'
                    ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                    : 'bg-surface border-border-subtle text-fg-secondary'
                }`}
              >
                Fade Radial
              </button>
              <button
                type="button"
                onClick={() => updatePreset({ invert: !preset.invert })}
                className={`py-1.5 rounded-xl border font-bold text-[11px] cursor-pointer ${
                  preset.invert
                    ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                    : 'bg-surface border-border-subtle text-fg-secondary'
                }`}
              >
                Inverter
              </button>
            </div>

            {/* Faixa horizontal fina (1 linha) para trocar entre Ângulo, Posição e Suavidade em 1 clique */}
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              {preset.shape === 'linear-fade' && (
                <button
                  type="button"
                  onClick={() => setFocusedMaskSlider((k) => (k === 'grad-angle' ? null : 'grad-angle'))}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border whitespace-nowrap cursor-pointer shrink-0 ${
                    focusedMaskSlider === 'grad-angle'
                      ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                      : 'bg-surface text-fg-secondary border-border-subtle'
                  }`}
                >
                  <span>Ângulo</span>
                  <span className="font-mono text-[10px] opacity-80">{preset.angle ?? 180}°</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setFocusedMaskSlider((k) => (k === 'grad-pos' ? null : 'grad-pos'))}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border whitespace-nowrap cursor-pointer shrink-0 ${
                  focusedMaskSlider === 'grad-pos'
                    ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                    : 'bg-surface text-fg-secondary border-border-subtle'
                }`}
              >
                <span>Posição</span>
                <span className="font-mono text-[10px] opacity-80">{preset.position ?? 50}%</span>
              </button>
              <button
                type="button"
                onClick={() => setFocusedMaskSlider((k) => (k === 'grad-feather' ? null : 'grad-feather'))}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border whitespace-nowrap cursor-pointer shrink-0 ${
                  focusedMaskSlider === 'grad-feather'
                    ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                    : 'bg-surface text-fg-secondary border-border-subtle'
                }`}
              >
                <span>Suavidade</span>
                <span className="font-mono text-[10px] opacity-80">{preset.feather || 20}px</span>
              </button>
            </div>

            {focusedMaskSlider === 'grad-angle' && preset.shape === 'linear-fade' && (
              <div className="p-2 rounded-xl bg-surface border border-border-subtle">
                <StudioLiveSlider
                  id="mask-grad-angle"
                  label="Ângulo"
                  value={preset.angle ?? 180}
                  min={0}
                  max={360}
                  unit="°"
                  onChange={(val) => updatePreset({ angle: val })}
                />
              </div>
            )}
            {focusedMaskSlider === 'grad-pos' && (
              <div className="p-2 rounded-xl bg-surface border border-border-subtle">
                <StudioLiveSlider
                  id="mask-grad-pos"
                  label="Posição da Transição"
                  value={preset.position ?? 50}
                  min={10}
                  max={90}
                  unit="%"
                  onChange={(val) => updatePreset({ position: val })}
                />
              </div>
            )}
            {focusedMaskSlider === 'grad-feather' && (
              <div className="p-2 rounded-xl bg-surface border border-border-subtle">
                <StudioLiveSlider
                  id="mask-grad-feather"
                  label="Suavidade"
                  value={preset.feather || 20}
                  min={0}
                  max={80}
                  unit="px"
                  onChange={(val) => updatePreset({ feather: val })}
                />
              </div>
            )}
          </div>
        )}

        {/* 3. Pincel */}
        {subTab === 'brush' && (
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => setMaskModalLayerId(selectedImage.id)}
              className="w-full py-2.5 rounded-xl bg-[#FFCC00] text-black font-black text-xs hover:bg-[#FFD633] flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">brush</span>
              <span>Abrir Pincel de Máscara</span>
            </button>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() =>
                  updateLayer(selectedImage.id, {
                    filters: {
                      ...(selectedImage.filters || {
                        brightness: 100, contrast: 100, saturation: 100, blur: 0,
                        grayscale: 0, sepia: 0, overlayDark: 0, temperature: 0, vignette: 0,
                      }),
                      isCutoutMask: true,
                      targetMaskAreaOnly: false,
                    },
                  })
                }
                className={`py-1.5 rounded-xl border text-[10px] font-bold cursor-pointer ${
                  selectedImage.filters?.isCutoutMask !== false
                    ? 'bg-[#FFCC00]/20 border-[#FFCC00] text-amber-700 dark:text-[#FFCC00]'
                    : 'bg-surface border-border-subtle text-fg-secondary'
                }`}
              >
                Recorte Total
              </button>
              <button
                type="button"
                onClick={() =>
                  updateLayer(selectedImage.id, {
                    filters: {
                      ...(selectedImage.filters || {
                        brightness: 100, contrast: 100, saturation: 100, blur: 0,
                        grayscale: 0, sepia: 0, overlayDark: 0, temperature: 0, vignette: 0,
                      }),
                      isCutoutMask: false,
                      targetMaskAreaOnly: true,
                    },
                  })
                }
                className={`py-1.5 rounded-xl border text-[10px] font-bold cursor-pointer ${
                  selectedImage.filters?.isCutoutMask === false
                    ? 'bg-[#FFCC00]/20 border-[#FFCC00] text-amber-700 dark:text-[#FFCC00]'
                    : 'bg-surface border-border-subtle text-fg-secondary'
                }`}
              >
                Edição Seletiva
              </button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => duplicateLayerWithMaskOnTop(selectedImage.id)}
                className="py-1.5 px-2 rounded-xl bg-surface border border-border-subtle hover:border-[#FFCC00] text-[10px] font-bold cursor-pointer"
              >
                Efeito Sanduíche
              </button>
              <button
                type="button"
                onClick={() =>
                  updateLayer(selectedImage.id, {
                    maskDataUrl: undefined,
                    maskPreset: { shape: 'none', feather: 0, invert: false },
                  })
                }
                className="py-1.5 px-2 rounded-xl bg-surface border border-border-subtle hover:border-red-500 text-red-400 text-[10px] font-bold cursor-pointer"
              >
                Limpar Máscara
              </button>
            </div>
          </div>
        )}

        {/* 4. Remover Fundo & Preset Lousa/Caderno */}
        {subTab === 'removeBg' && (
          <div className="space-y-3">
            {/* Fundo Sólido */}
            <div className="p-2.5 rounded-xl bg-surface border border-border-subtle space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-fg-muted">
                  Fundo Sólido Instantâneo
                </span>
                <div className="flex gap-1 text-[9px] font-bold">
                  <button
                    type="button"
                    onClick={() => setSampleMode('edges')}
                    className={`px-1.5 py-0.5 rounded cursor-pointer ${sampleMode === 'edges' ? 'bg-[#FFCC00] text-black' : 'bg-surface-hover text-fg-muted'}`}
                  >
                    Bordas
                  </button>
                  <button
                    type="button"
                    onClick={() => setSampleMode('corners')}
                    className={`px-1.5 py-0.5 rounded cursor-pointer ${sampleMode === 'corners' ? 'bg-[#FFCC00] text-black' : 'bg-surface-hover text-fg-muted'}`}
                  >
                    Cantos
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setFocusedMaskSlider((k) => (k === 'bg-tol' ? null : 'bg-tol'))}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border whitespace-nowrap cursor-pointer shrink-0 ${
                    focusedMaskSlider === 'bg-tol'
                      ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                      : 'bg-surface-hover text-fg-secondary border-border-subtle'
                  }`}
                >
                  <span>Tolerância</span>
                  <span className="font-mono text-[10px] opacity-80">{tolerance}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFocusedMaskSlider((k) => (k === 'bg-feather' ? null : 'bg-feather'))}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border whitespace-nowrap cursor-pointer shrink-0 ${
                    focusedMaskSlider === 'bg-feather'
                      ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                      : 'bg-surface-hover text-fg-secondary border-border-subtle'
                  }`}
                >
                  <span>Suavidade</span>
                  <span className="font-mono text-[10px] opacity-80">{bgFeather}</span>
                </button>
              </div>
              {focusedMaskSlider === 'bg-tol' && (
                <StudioLiveSlider
                  id="bg-tolerance"
                  label="Tolerância"
                  value={tolerance}
                  min={5}
                  max={110}
                  transparentScrub={false}
                  onChange={setTolerance}
                />
              )}
              {focusedMaskSlider === 'bg-feather' && (
                <StudioLiveSlider
                  id="bg-feather"
                  label="Suavidade"
                  value={bgFeather}
                  min={0}
                  max={40}
                  transparentScrub={false}
                  onChange={setBgFeather}
                />
              )}
              <button
                type="button"
                disabled={processing}
                onClick={handleRunSolidBgRemoval}
                className="w-full py-2 rounded-xl bg-[#FFCC00] text-black font-bold text-xs hover:bg-[#FFD633] disabled:opacity-50 cursor-pointer"
              >
                {processing ? 'Processando...' : 'Remover Fundo Sólido'}
              </button>
            </div>

            {/* Preset Extrair Escrita de Lousa / Caderno */}
            <div className="p-2.5 rounded-xl bg-surface border border-border-subtle space-y-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-fg-muted block">
                Extrair Escrita de Lousa / Caderno
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setBoardMode('dark-board');
                    setBoardThreshold(128);
                  }}
                  className={`py-1 rounded-lg border text-[10px] font-bold cursor-pointer ${
                    boardMode === 'dark-board' ? 'bg-[#FFCC00] text-black border-[#FFCC00]' : 'bg-surface-hover border-border-subtle'
                  }`}
                >
                  Lousa Escura (Giz)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBoardMode('light-paper');
                    setBoardThreshold(155);
                  }}
                  className={`py-1 rounded-lg border text-[10px] font-bold cursor-pointer ${
                    boardMode === 'light-paper' ? 'bg-[#FFCC00] text-black border-[#FFCC00]' : 'bg-surface-hover border-border-subtle'
                  }`}
                >
                  Papel Branco (Caneta)
                </button>
              </div>
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setFocusedMaskSlider((k) => (k === 'board-thresh' ? null : 'board-thresh'))}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border whitespace-nowrap cursor-pointer shrink-0 ${
                    focusedMaskSlider === 'board-thresh'
                      ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                      : 'bg-surface-hover text-fg-secondary border-border-subtle'
                  }`}
                >
                  <span>Limiar</span>
                  <span className="font-mono text-[10px] opacity-80">{boardThreshold}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFocusedMaskSlider((k) => (k === 'board-contrast' ? null : 'board-contrast'))}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold border whitespace-nowrap cursor-pointer shrink-0 ${
                    focusedMaskSlider === 'board-contrast'
                      ? 'bg-[#FFCC00] text-black border-[#FFCC00]'
                      : 'bg-surface-hover text-fg-secondary border-border-subtle'
                  }`}
                >
                  <span>Contraste</span>
                  <span className="font-mono text-[10px] opacity-80">{boardContrast}</span>
                </button>
              </div>
              {focusedMaskSlider === 'board-thresh' && (
                <StudioLiveSlider
                  id="board-threshold"
                  label="Limiar"
                  value={boardThreshold}
                  min={40}
                  max={220}
                  transparentScrub={false}
                  onChange={setBoardThreshold}
                />
              )}
              {focusedMaskSlider === 'board-contrast' && (
                <StudioLiveSlider
                  id="board-contrast"
                  label="Contraste"
                  value={boardContrast}
                  min={1}
                  max={3.5}
                  step={0.1}
                  transparentScrub={false}
                  onChange={setBoardContrast}
                />
              )}
              <button
                type="button"
                disabled={processing}
                onClick={handleRunBoardExtraction}
                className="w-full py-2 rounded-xl bg-[#00D4FF] text-black font-bold text-xs hover:brightness-110 disabled:opacity-50 cursor-pointer"
              >
                {processing ? 'Extraindo...' : 'Extrair Escrita Transparente'}
              </button>
            </div>

            {statusMsg && (
              <p className="text-[11px] font-semibold text-amber-600 dark:text-amber-300 leading-snug">
                {statusMsg}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

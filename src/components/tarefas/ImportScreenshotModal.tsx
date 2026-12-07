// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Task } from '@/types';
import type { MergedDimensionOption } from '@/lib/dimensions-helper';
import {
  compressScreenshotFile,
  type CompressedScreenshot,
} from '@/lib/screenshot-image-client';
import {
  MAX_SCREENSHOT_FILES,
  MAX_SCREENSHOT_PAYLOAD_BYTES,
  validateScreenshotUploadBatch,
  type ParsedScreenshotTask,
  type ScreenshotPriority,
} from '@/lib/screenshot-task-parser';
import { createTasksBatchAction } from '@/app/(dashboard)/actions';

interface ImportScreenshotModalProps {
  isOpen: boolean;
  onClose: () => void;
  dimensions: MergedDimensionOption[];
  onTasksCreated: (created: Task[]) => void;
}

const PRIORITY_OPTIONS: ScreenshotPriority[] = ['Alta', 'Média', 'Baixa'];

const PRIORITY_BADGE_CLASSES: Record<ScreenshotPriority, string> = {
  Alta: 'bg-rose-500/15 text-rose-500 border-rose-500/40',
  Média: 'bg-amber-500/15 text-amber-500 border-amber-500/40',
  Baixa: 'bg-emerald-500/15 text-emerald-500 border-emerald-500/40',
};

export function ImportScreenshotModal({
  isOpen,
  onClose,
  dimensions,
  onTasksCreated,
}: ImportScreenshotModalProps) {
  const [step, setStep] = useState<'upload' | 'staging'>('upload');
  const [images, setImages] = useState<CompressedScreenshot[]>([]);
  const [isCompressing, setIsCompressing] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Staging state
  const [stagedTasks, setStagedTasks] = useState<ParsedScreenshotTask[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [selectedForMerge, setSelectedForMerge] = useState<string[]>([]);

  // Pointer drag-and-drop state (works on both desktop mouse & mobile touch)
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [hoveredDimensionId, setHoveredDimensionId] = useState<string | null>(null);
  const [dragPointerPos, setDragPointerPos] = useState<{ x: number; y: number } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const dimensionById = useMemo(() => {
    const map = new Map<string, MergedDimensionOption>();
    for (const d of dimensions) {
      map.set(d.id || d.value, d);
    }
    return map;
  }, [dimensions]);

  const totalCompressedBytes = useMemo(
    () => images.reduce((acc, item) => acc + item.compressedBytes, 0),
    [images]
  );

  const resetAll = useCallback(() => {
    setStep('upload');
    setImages([]);
    setIsCompressing(false);
    setIsAnalyzing(false);
    setIsSaving(false);
    setIsDraggingFiles(false);
    setErrorMsg(null);
    setStagedTasks([]);
    setEditingId(null);
    setEditingValue('');
    setSelectedForMerge([]);
    setDraggingTaskId(null);
    setHoveredDimensionId(null);
    setDragPointerPos(null);
  }, []);

  const handleClose = useCallback(() => {
    if (isAnalyzing || isSaving) return;
    resetAll();
    onClose();
  }, [isAnalyzing, isSaving, resetAll, onClose]);

  const processFiles = useCallback(
    async (fileList: File[]) => {
      const imageFiles = fileList.filter((f) => f.type.startsWith('image/'));
      if (imageFiles.length === 0) {
        setErrorMsg('Selecione ou cole apenas arquivos de imagem (PNG, JPG, WebP).');
        return;
      }

      setErrorMsg(null);
      setIsCompressing(true);
      try {
        const remainingSlots = Math.max(0, MAX_SCREENSHOT_FILES - images.length);
        if (remainingSlots === 0) {
          setErrorMsg(`Limite máximo de ${MAX_SCREENSHOT_FILES} prints atingido.`);
          return;
        }
        const slice = imageFiles.slice(0, remainingSlots);
        const compressedList: CompressedScreenshot[] = [];
        for (const file of slice) {
          const compressed = await compressScreenshotFile(file);
          compressedList.push(compressed);
        }

        const merged = [...images, ...compressedList];
        const validation = validateScreenshotUploadBatch(
          merged.map((m) => ({ mimeType: m.mimeType, byteLength: m.compressedBytes }))
        );
        if (!validation.ok) {
          setErrorMsg(validation.error);
          return;
        }
        setImages(merged);
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : 'Erro ao processar imagem.');
      } finally {
        setIsCompressing(false);
      }
    },
    [images]
  );

  // Paste (Ctrl+V) support while modal is open
  useEffect(() => {
    if (!isOpen || step !== 'upload') return;
    const handlePaste = (e: ClipboardEvent) => {
      const items = Array.from(e.clipboardData?.items || []);
      const files: File[] = [];
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        void processFiles(files);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [isOpen, step, processFiles]);

  // Esc to close modal (unless editing inline title)
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editingId) {
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, editingId, handleClose]);

  // Pointer drag tracking for desktop & touch dimension reassignment
  useEffect(() => {
    if (!draggingTaskId) return;

    const findDropDimension = (clientX: number, clientY: number): string | null => {
      const el = document.elementFromPoint(clientX, clientY);
      const dropZone = el?.closest<HTMLElement>('[data-drop-dimension-id]');
      return dropZone?.dataset.dropDimensionId ?? null;
    };

    const handlePointerMove = (e: PointerEvent) => {
      setDragPointerPos({ x: e.clientX, y: e.clientY });
      setHoveredDimensionId(findDropDimension(e.clientX, e.clientY));
    };

    const handlePointerUp = (e: PointerEvent) => {
      const targetDim = findDropDimension(e.clientX, e.clientY);
      if (targetDim !== null) {
        const nextDimId = targetDim === '__none__' ? null : targetDim;
        setStagedTasks((prev) =>
          prev.map((t) =>
            t.tempId === draggingTaskId ? { ...t, suggestedDimensionId: nextDimId } : t
          )
        );
      }
      setDraggingTaskId(null);
      setHoveredDimensionId(null);
      setDragPointerPos(null);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [draggingTaskId]);

  const handleAnalyze = async () => {
    if (images.length === 0 || isAnalyzing) return;
    setErrorMsg(null);
    setIsAnalyzing(true);
    try {
      const res = await fetch('/api/tasks/from-screenshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: images.map((img) => ({
            mimeType: img.mimeType,
            base64: img.base64,
          })),
          dimensions: dimensions.map((d) => ({
            id: d.id || d.value,
            label: d.label,
            organizationId: d.organizationId || null,
            isOrganization: d.source !== 'column',
          })),
        }),
      });
      const data = (await res.json()) as { tasks?: ParsedScreenshotTask[]; error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Falha ao analisar prints.');
        return;
      }
      const extracted = Array.isArray(data.tasks) ? data.tasks : [];
      if (extracted.length === 0) {
        setErrorMsg('Nenhuma tarefa acionável foi identificada nos prints enviados.');
        return;
      }
      setStagedTasks(extracted);
      setSelectedForMerge([]);
      setStep('staging');
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Erro de conexão ao analisar prints.'
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const startInlineEdit = (task: ParsedScreenshotTask) => {
    setEditingId(task.tempId);
    setEditingValue(task.title);
  };

  const commitInlineEdit = () => {
    if (!editingId) return;
    const trimmed = editingValue.trim();
    if (trimmed) {
      setStagedTasks((prev) =>
        prev.map((t) => (t.tempId === editingId ? { ...t, title: trimmed } : t))
      );
    }
    setEditingId(null);
    setEditingValue('');
  };

  const cancelInlineEdit = () => {
    setEditingId(null);
    setEditingValue('');
  };

  const removeStagedTask = (tempId: string) => {
    setStagedTasks((prev) => prev.filter((t) => t.tempId !== tempId));
    setSelectedForMerge((prev) => prev.filter((id) => id !== tempId));
  };

  const toggleMergeSelection = (tempId: string) => {
    setSelectedForMerge((prev) => {
      if (prev.includes(tempId)) return prev.filter((id) => id !== tempId);
      if (prev.length >= 2) return [prev[1], tempId];
      return [...prev, tempId];
    });
  };

  const mergeSelectedTasks = () => {
    if (selectedForMerge.length !== 2) return;
    const [firstId, secondId] = selectedForMerge;
    const first = stagedTasks.find((t) => t.tempId === firstId);
    const second = stagedTasks.find((t) => t.tempId === secondId);
    if (!first || !second) return;

    const mergedTitle = `${first.title} + ${second.title}`.slice(0, 180);
    const mergedDescription = [first.description, second.description]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 2000);
    const mergedQuote = [first.sourceQuote, second.sourceQuote]
      .filter(Boolean)
      .join(' | ')
      .slice(0, 400);
    const priorityRank: Record<ScreenshotPriority, number> = { Alta: 3, Média: 2, Baixa: 1 };
    const mergedPriority =
      priorityRank[first.suggestedPriority] >= priorityRank[second.suggestedPriority]
        ? first.suggestedPriority
        : second.suggestedPriority;

    setStagedTasks((prev) =>
      prev
        .map((t) =>
          t.tempId === first.tempId
            ? {
                ...t,
                title: mergedTitle,
                description: mergedDescription,
                sourceQuote: mergedQuote,
                suggestedPriority: mergedPriority,
                suggestedDimensionId: t.suggestedDimensionId ?? second.suggestedDimensionId,
              }
            : t
        )
        .filter((t) => t.tempId !== second.tempId)
    );
    setSelectedForMerge([]);
  };

  const handleSaveBatch = async () => {
    if (stagedTasks.length === 0 || isSaving) return;
    setErrorMsg(null);
    setIsSaving(true);
    try {
      const payload = stagedTasks.map((t) => {
        const dim = t.suggestedDimensionId ? dimensionById.get(t.suggestedDimensionId) : undefined;
        const descriptionParts = [t.description];
        if (t.sourceQuote) {
          descriptionParts.push(`Trecho do WhatsApp: "${t.sourceQuote}"`);
        }
        return {
          nome: t.title,
          descricao: descriptionParts.filter(Boolean).join('\n\n') || null,
          dimensao: dim ? dim.label : null,
          prioridade: t.suggestedPriority,
          organization_id: dim?.organizationId || null,
        };
      });

      const result = await createTasksBatchAction(payload);
      if (!result.ok) {
        setErrorMsg(result.error);
        return;
      }
      onTasksCreated(result.tasks);
      resetAll();
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar tarefas em lote.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  const draggingTask = draggingTaskId
    ? stagedTasks.find((t) => t.tempId === draggingTaskId) ?? null
    : null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="bg-surface border border-border-subtle rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-4 border-b border-border-subtle bg-app/60">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="material-symbols-outlined text-[22px] text-[var(--accent-primary)]">
              screenshot_region
            </span>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-fg truncate">
                {step === 'upload'
                  ? 'Importar Tarefas de Print do WhatsApp'
                  : `Revisar ${stagedTasks.length} ${stagedTasks.length === 1 ? 'tarefa extraída' : 'tarefas extraídas'}`}
              </h2>
              <p className="text-[11px] text-fg-muted truncate">
                {step === 'upload'
                  ? 'Envie, arraste ou cole (Ctrl+V) um ou mais prints para extrair tarefas automaticamente.'
                  : 'Arraste para uma dimensão, edite títulos inline, mescle ou remova cards antes de salvar.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isAnalyzing || isSaving}
            className="text-fg-muted hover:text-fg p-1 rounded-lg hover:bg-surface-hover transition-colors cursor-pointer disabled:opacity-40"
            title="Fechar"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {errorMsg && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs sm:text-sm text-rose-400 flex items-start gap-2.5">
              <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">error</span>
              <span>{errorMsg}</span>
            </div>
          )}

          {step === 'upload' ? (
            <>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFiles(true);
                }}
                onDragLeave={() => setIsDraggingFiles(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingFiles(false);
                  const files = Array.from(e.dataTransfer.files || []);
                  if (files.length > 0) void processFiles(files);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-2xl p-6 sm:p-8 text-center cursor-pointer transition-all ${
                  isDraggingFiles
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10'
                    : 'border-border-subtle hover:border-[var(--accent-primary)]/70 bg-app/40'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    if (files.length > 0) void processFiles(files);
                    e.target.value = '';
                  }}
                />
                <span className="material-symbols-outlined text-[38px] text-[var(--accent-primary)] mb-2 block">
                  add_photo_alternate
                </span>
                <p className="text-sm font-bold text-fg">
                  {isCompressing
                    ? 'Comprimindo imagens para envio leve...'
                    : 'Clique para selecionar, arraste aqui ou cole com Ctrl+V'}
                </p>
                <p className="text-xs text-fg-muted mt-1">
                  Até {MAX_SCREENSHOT_FILES} prints • Redimensionamento automático (~1360px WebP/JPEG) • Limite seguro{' '}
                  {(MAX_SCREENSHOT_PAYLOAD_BYTES / 1_000_000).toFixed(1)} MB
                </p>
              </div>

              {images.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs text-fg-muted">
                    <span className="font-semibold text-fg">
                      {images.length} {images.length === 1 ? 'print pronto' : 'prints prontos'}
                    </span>
                    <span>
                      {(totalCompressedBytes / 1024).toFixed(0)} KB /{' '}
                      {(MAX_SCREENSHOT_PAYLOAD_BYTES / 1_000_000).toFixed(1)} MB
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {images.map((img) => (
                      <div
                        key={img.id}
                        className="relative group rounded-xl border border-border-subtle bg-app overflow-hidden"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={img.dataUrl}
                          alt={img.name}
                          className="w-full h-32 object-cover"
                        />
                        <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10px] text-fg-muted bg-surface/90 border-t border-border-subtle">
                          <span className="truncate font-medium text-fg">{img.name}</span>
                          <span className="shrink-0">{(img.compressedBytes / 1024).toFixed(0)} KB</span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setImages((prev) => prev.filter((item) => item.id !== img.id));
                          }}
                          className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/75 text-white flex items-center justify-center hover:bg-rose-600 transition-colors cursor-pointer"
                          title="Remover print"
                        >
                          <span className="material-symbols-outlined text-[14px]">close</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {/* Dimension Drop Targets (Desktop & Mobile touch compatible) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-fg-muted">
                    Dimensões (arraste um card até aqui ou use o seletor no card)
                  </span>
                  {selectedForMerge.length === 2 && (
                    <button
                      type="button"
                      onClick={mergeSelectedTasks}
                      className="px-2.5 py-1 rounded-lg bg-[var(--accent-primary)] text-white text-xs font-bold flex items-center gap-1 hover:brightness-110 transition-all cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[15px]">merge</span>
                      Mesclar 2 selecionadas
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5 p-2.5 rounded-xl bg-app/60 border border-border-subtle">
                  <div
                    data-drop-dimension-id="__none__"
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all select-none ${
                      hoveredDimensionId === '__none__'
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-fg scale-105'
                        : 'border-border-subtle bg-surface text-fg-muted'
                    }`}
                  >
                    Sem dimensão
                  </div>
                  {dimensions.map((dim) => {
                    const dimKey = dim.id || dim.value;
                    const isHovered = hoveredDimensionId === dimKey;
                    return (
                      <div
                        key={dimKey}
                        data-drop-dimension-id={dimKey}
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all select-none flex items-center gap-1.5 ${
                          isHovered
                            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/20 text-fg scale-105 shadow-sm'
                            : 'border-border-subtle bg-surface text-fg'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: dim.primary_color || 'var(--accent-primary)' }}
                        />
                        {dim.label}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Staged Task Cards */}
              {stagedTasks.length === 0 ? (
                <div className="text-center py-8 text-sm text-fg-muted">
                  Todos os cards foram removidos. Volte para enviar novos prints.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {stagedTasks.map((task) => {
                    const isEditing = editingId === task.tempId;
                    const isSelectedMerge = selectedForMerge.includes(task.tempId);
                    const isBeingDragged = draggingTaskId === task.tempId;
                    return (
                      <div
                        key={task.tempId}
                        className={`rounded-xl border p-3.5 bg-app/50 transition-all ${
                          isBeingDragged
                            ? 'opacity-50 border-[var(--accent-primary)]'
                            : isSelectedMerge
                              ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/5'
                              : 'border-border-subtle hover:border-border-strong'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          {/* Pointer Drag Handle (Mouse + Touch) */}
                          <button
                            type="button"
                            onPointerDown={(e) => {
                              e.preventDefault();
                              setDraggingTaskId(task.tempId);
                              setDragPointerPos({ x: e.clientX, y: e.clientY });
                            }}
                            className="touch-none p-1 rounded-md text-fg-muted hover:text-fg hover:bg-surface-hover cursor-grab active:cursor-grabbing shrink-0 mt-0.5"
                            title="Arrastar para mudar dimensão"
                          >
                            <span className="material-symbols-outlined text-[18px]">drag_indicator</span>
                          </button>

                          <div className="flex-1 min-w-0 space-y-2">
                            {/* Inline Editable Title */}
                            {isEditing ? (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  autoFocus
                                  value={editingValue}
                                  onChange={(e) => setEditingValue(e.target.value)}
                                  onBlur={commitInlineEdit}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      commitInlineEdit();
                                    } else if (e.key === 'Escape') {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      cancelInlineEdit();
                                    }
                                  }}
                                  className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-surface border border-[var(--accent-primary)] text-sm font-bold text-fg focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    commitInlineEdit();
                                  }}
                                  className="px-2 py-1 rounded-lg bg-[var(--accent-primary)] text-white text-xs font-bold cursor-pointer"
                                  title="Confirmar título"
                                >
                                  ›
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => startInlineEdit(task)}
                                className="text-left text-sm font-bold text-fg hover:text-[var(--accent-primary)] transition-colors cursor-text w-full break-words"
                                title="Clique para editar o título"
                              >
                                {task.title}
                              </button>
                            )}

                            {task.description && (
                              <p className="text-xs text-fg-secondary whitespace-pre-line">
                                {task.description}
                              </p>
                            )}

                            {task.sourceQuote && (
                              <p className="text-[11px] text-fg-muted italic border-l-2 border-border-subtle pl-2">
                                “{task.sourceQuote}”
                              </p>
                            )}

                            {/* Controls row: Quick Dimension Selector + Priority + Merge + Remove */}
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <select
                                value={task.suggestedDimensionId || ''}
                                onChange={(e) => {
                                  const val = e.target.value || null;
                                  setStagedTasks((prev) =>
                                    prev.map((t) =>
                                      t.tempId === task.tempId ? { ...t, suggestedDimensionId: val } : t
                                    )
                                  );
                                }}
                                aria-label="Dimensão da tarefa"
                                className="h-7 px-2 rounded-lg bg-surface border border-border-subtle text-xs font-semibold text-fg focus:outline-none focus:border-[var(--accent-primary)]"
                              >
                                <option value="">Sem dimensão</option>
                                {dimensions.map((d) => {
                                  const dimKey = d.id || d.value;
                                  return (
                                    <option key={dimKey} value={dimKey}>
                                      {d.label}
                                    </option>
                                  );
                                })}
                              </select>

                              <select
                                value={task.suggestedPriority}
                                onChange={(e) => {
                                  const nextP = e.target.value as ScreenshotPriority;
                                  setStagedTasks((prev) =>
                                    prev.map((t) =>
                                      t.tempId === task.tempId ? { ...t, suggestedPriority: nextP } : t
                                    )
                                  );
                                }}
                                aria-label="Prioridade sugerida"
                                className={`h-7 px-2 rounded-lg border text-xs font-bold focus:outline-none ${
                                  PRIORITY_BADGE_CLASSES[task.suggestedPriority]
                                }`}
                              >
                                {PRIORITY_OPTIONS.map((p) => (
                                  <option key={p} value={p} className="bg-surface text-fg">
                                    {p}
                                  </option>
                                ))}
                              </select>

                              <button
                                type="button"
                                onClick={() => toggleMergeSelection(task.tempId)}
                                className={`h-7 px-2 rounded-lg border text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                                  isSelectedMerge
                                    ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)] text-fg'
                                    : 'bg-surface border-border-subtle text-fg-muted hover:text-fg'
                                }`}
                                title="Selecionar 2 cards para mesclar"
                              >
                                <span className="material-symbols-outlined text-[14px]">merge</span>
                                {isSelectedMerge ? 'Selecionada' : 'Mesclar'}
                              </button>

                              <button
                                type="button"
                                onClick={() => removeStagedTask(task.tempId)}
                                className="h-7 px-2 rounded-lg border border-border-subtle bg-surface text-fg-muted hover:text-rose-400 hover:border-rose-500/40 text-[11px] font-semibold flex items-center gap-1 cursor-pointer ml-auto"
                                title="Remover card"
                              >
                                <span className="material-symbols-outlined text-[14px]">delete</span>
                                Remover
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-t border-border-subtle bg-app/60">
          {step === 'upload' ? (
            <>
              <button
                type="button"
                onClick={handleClose}
                disabled={isAnalyzing}
                className="px-4 py-2 rounded-xl border border-border-subtle text-xs sm:text-sm font-bold text-fg-secondary hover:text-fg hover:bg-surface-hover transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleAnalyze}
                disabled={images.length === 0 || isCompressing || isAnalyzing}
                className="px-4 py-2 rounded-xl bg-[var(--accent-primary)] text-white text-xs sm:text-sm font-extrabold flex items-center gap-2 hover:brightness-110 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <span className="material-symbols-outlined text-[18px]">auto_awesome</span>
                {isAnalyzing ? 'Analisando prints...' : 'Analisar prints'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setStep('upload');
                  setErrorMsg(null);
                }}
                disabled={isSaving}
                className="px-4 py-2 rounded-xl border border-border-subtle text-xs sm:text-sm font-bold text-fg-secondary hover:text-fg hover:bg-surface-hover transition-colors cursor-pointer"
              >
                Voltar aos prints
              </button>
              <button
                type="button"
                onClick={handleSaveBatch}
                disabled={stagedTasks.length === 0 || isSaving}
                className="px-4 py-2 rounded-xl bg-[var(--accent-primary)] text-white text-xs sm:text-sm font-extrabold flex items-center gap-2 hover:brightness-110 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <span className="material-symbols-outlined text-[18px]">check_circle</span>
                {isSaving
                  ? 'Salvando tarefas...'
                  : `Criar ${stagedTasks.length} ${stagedTasks.length === 1 ? 'tarefa' : 'tarefas'}`}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Floating Drag Ghost */}
      {draggingTask && dragPointerPos && (
        <div
          className="fixed z-[60] pointer-events-none px-3 py-1.5 rounded-lg bg-surface border border-[var(--accent-primary)] shadow-2xl text-xs font-bold text-fg max-w-[240px] truncate"
          style={{
            left: dragPointerPos.x + 12,
            top: dragPointerPos.y + 12,
          }}
        >
          {draggingTask.title}
        </div>
      )}
    </div>
  );
}

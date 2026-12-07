// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  compressScreenshotFile,
  type CompressedScreenshot,
} from '@/lib/screenshot-image-client';
import {
  MAX_SCREENSHOT_FILES,
  MAX_SCREENSHOT_PAYLOAD_BYTES,
  validateScreenshotUploadBatch,
} from '@/lib/screenshot-task-parser';
import type {
  FinanceAccount,
  FinanceCategory,
  FinanceTransaction,
  FinanceTransactionKind,
} from '@/lib/finance/finance-types';
import {
  detectDuplicateFinanceTransaction,
  type ParsedFinanceScreenshotItem,
} from '@/lib/finance/screenshot-finance-parser';
import { createFinanceTransactionsBatchAction } from '@/app/(dashboard)/finance-actions';
import type { MergedDimensionOption } from '@/lib/dimensions-helper';

interface ImportFinanceScreenshotModalProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: FinanceAccount[];
  categories: FinanceCategory[];
  existingTransactions: FinanceTransaction[];
  dimensions: MergedDimensionOption[];
  defaultDimensao?: string;
  onImported: () => Promise<void> | void;
}

function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

function parseBRLInputToCents(raw: string): number {
  const cleaned = raw.replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return 0;
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
}

export function ImportFinanceScreenshotModal({
  isOpen,
  onClose,
  accounts,
  categories,
  existingTransactions,
  dimensions,
  defaultDimensao = 'pessoal',
  onImported,
}: ImportFinanceScreenshotModalProps) {
  const [step, setStep] = useState<'upload' | 'staging'>('upload');
  const [images, setImages] = useState<CompressedScreenshot[]>([]);
  const [isCompressing, setIsCompressing] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [stagedItems, setStagedItems] = useState<ParsedFinanceScreenshotItem[]>([]);
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeAccounts = useMemo(
    () => accounts.filter((a) => !a.is_archived),
    [accounts]
  );

  const totalCompressedBytes = useMemo(
    () => images.reduce((acc, img) => acc + img.compressedBytes, 0),
    [images]
  );

  const selectedItems = useMemo(
    () => stagedItems.filter((item) => item.selected),
    [stagedItems]
  );

  const resetAll = useCallback(() => {
    setStep('upload');
    setImages([]);
    setIsCompressing(false);
    setIsAnalyzing(false);
    setIsSaving(false);
    setIsDraggingFiles(false);
    setErrorMsg(null);
    setStagedItems([]);
    setAmountDrafts({});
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
        setErrorMsg('Selecione ou cole imagens válidas (PNG, JPG ou WebP).');
        return;
      }

      const remainingSlots = MAX_SCREENSHOT_FILES - images.length;
      if (remainingSlots <= 0) {
        setErrorMsg(`Limite máximo de ${MAX_SCREENSHOT_FILES} prints por envio atingido.`);
        return;
      }

      setErrorMsg(null);
      setIsCompressing(true);
      try {
        const compressedList: CompressedScreenshot[] = [];
        for (const file of imageFiles.slice(0, remainingSlots)) {
          const compressed = await compressScreenshotFile(file);
          compressedList.push(compressed);
        }

        const nextImages = [...images, ...compressedList];
        const validation = validateScreenshotUploadBatch(
          nextImages.map((i) => ({ mimeType: i.mimeType, byteLength: i.compressedBytes }))
        );
        if (!validation.ok) {
          setErrorMsg(validation.error || 'Lote de imagens inválido.');
          return;
        }
        setImages(nextImages);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Não foi possível comprimir a imagem.'
        );
      } finally {
        setIsCompressing(false);
      }
    },
    [images]
  );

  useEffect(() => {
    if (!isOpen || step !== 'upload') return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) pastedFiles.push(f);
        }
      }
      if (pastedFiles.length > 0) {
        e.preventDefault();
        void processFiles(pastedFiles);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isOpen, step, processFiles]);

  const handleAnalyze = async () => {
    if (images.length === 0 || isAnalyzing) return;
    setErrorMsg(null);
    setIsAnalyzing(true);
    try {
      const res = await fetch('/api/finance/from-screenshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: images.map((img) => ({
            mimeType: img.mimeType,
            base64: img.base64,
          })),
          defaultAccountId: activeAccounts[0]?.id ?? '',
          defaultDimensao,
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        transactions?: ParsedFinanceScreenshotItem[];
        error?: string;
      };

      if (!res.ok) {
        setErrorMsg(payload.error || 'Falha ao analisar os prints.');
        return;
      }

      const extracted = Array.isArray(payload.transactions) ? payload.transactions : [];
      if (extracted.length === 0) {
        setErrorMsg(
          'Nenhuma movimentação financeira válida encontrada nos prints. Verifique se o extrato está legível.'
        );
        return;
      }

      const drafts: Record<string, string> = {};
      for (const tx of extracted) {
        drafts[tx.tempId] = centsToInput(tx.amountCents);
      }
      setAmountDrafts(drafts);
      setStagedItems(extracted);
      setImages([]); // Descarta imagens da memória após extração
      setStep('staging');
    } catch {
      setErrorMsg('Erro de conexão ao processar os prints.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const updateItem = (
    tempId: string,
    patch: Partial<ParsedFinanceScreenshotItem>
  ) => {
    setStagedItems((prev) =>
      prev.map((item) => {
        if (item.tempId !== tempId) return item;
        const next = { ...item, ...patch };
        const dup = detectDuplicateFinanceTransaction(
          {
            date: next.date,
            amountCents: next.amountCents,
            accountId: next.accountId,
          },
          existingTransactions
        );
        return {
          ...next,
          isPossibleDuplicate: dup.isDuplicate,
          duplicateReason: dup.reason,
        };
      })
    );
  };

  const removeItem = (tempId: string) => {
    setStagedItems((prev) => prev.filter((item) => item.tempId !== tempId));
  };

  const handleSaveBatch = async () => {
    if (selectedItems.length === 0 || isSaving) return;
    setErrorMsg(null);
    setIsSaving(true);
    try {
      const res = await createFinanceTransactionsBatchAction(
        selectedItems.map((item) => ({
          title: item.description,
          amount_cents: item.amountCents,
          kind: item.type,
          account_id: item.accountId,
          destination_account_id:
            item.type === 'transfer' ? item.destinationAccountId : null,
          category_id: item.categoryId,
          competence_date: item.date,
          due_date: item.date,
          status: 'settled',
          dimensao: item.dimensao || 'pessoal',
          notes: 'Importado via print',
        }))
      );

      if (!res.ok) {
        setErrorMsg(res.error || 'Erro ao salvar lançamentos em lote.');
        return;
      }

      await onImported();
      resetAll();
      onClose();
    } catch {
      setErrorMsg('Erro inesperado ao salvar os lançamentos.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Importar lançamentos por print"
      className="fixed inset-0 z-[190] flex items-center justify-center bg-black/65 p-3 sm:p-6 backdrop-blur-sm"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined text-[22px] text-[var(--accent-primary)]">
              receipt_long
            </span>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-fg">
                Importar Lançamentos por Print
              </h3>
              <p className="text-[11px] text-fg-muted">
                {step === 'upload'
                  ? 'Envie ou cole (Ctrl+V) prints de extratos, faturas ou movimentações'
                  : `${stagedItems.length} movimentação(ões) extraída(s) • Revise antes de salvar`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={isAnalyzing || isSaving}
            className="flex h-8 w-8 items-center justify-center rounded-full border border-border-subtle bg-app text-fg-muted hover:text-fg disabled:opacity-50 cursor-pointer"
            aria-label="Fechar modal"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {errorMsg && (
            <div className="flex items-start justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-400">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="shrink-0 hover:opacity-75 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>
          )}

          {activeAccounts.length === 0 && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-400">
              Cadastre ao menos uma conta financeira antes de importar lançamentos.
            </div>
          )}

          {step === 'upload' ? (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFiles(true);
                }}
                onDragLeave={() => setIsDraggingFiles(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingFiles(false);
                  void processFiles(Array.from(e.dataTransfer.files));
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
                  isDraggingFiles
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10'
                    : 'border-border-subtle bg-app hover:border-[var(--accent-primary)]/60'
                }`}
              >
                <span className="material-symbols-outlined text-[36px] text-[var(--accent-primary)]">
                  add_photo_alternate
                </span>
                <p className="text-xs sm:text-sm font-semibold text-fg">
                  Clique para selecionar, arraste imagens ou pressione Ctrl+V
                </p>
                <p className="text-[11px] text-fg-muted">
                  Até {MAX_SCREENSHOT_FILES} prints • Compressão automática (&lt;{' '}
                  {(MAX_SCREENSHOT_PAYLOAD_BYTES / 1_000_000).toFixed(1)} MB) • Imagem não é salva no servidor
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) {
                      void processFiles(Array.from(e.target.files));
                      e.target.value = '';
                    }
                  }}
                />
              </div>

              {images.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-fg-secondary">
                    <span>
                      {images.length} print(s) pronto(s) ({(totalCompressedBytes / 1024).toFixed(0)} KB)
                    </span>
                    <button
                      type="button"
                      onClick={() => setImages([])}
                      className="text-rose-400 hover:underline cursor-pointer"
                    >
                      Limpar tudo
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {images.map((img, idx) => (
                      <div
                        key={img.id}
                        className="relative overflow-hidden rounded-xl border border-border-subtle bg-app"
                      >
                        <img
                          src={`data:${img.mimeType};base64,${img.base64}`}
                          alt={`Print ${idx + 1}`}
                          className="h-28 w-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setImages((prev) => prev.filter((item) => item.id !== img.id))
                          }
                          className="absolute top-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/75 text-white hover:bg-rose-600 cursor-pointer"
                          aria-label={`Remover print ${idx + 1}`}
                        >
                          <span className="material-symbols-outlined text-[14px]">close</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {stagedItems.map((item) => {
                const compatibleCategories = categories.filter(
                  (c) => c.kind === item.type
                );
                return (
                  <div
                    key={item.tempId}
                    className={`rounded-xl border p-3 space-y-2.5 transition-opacity ${
                      item.selected
                        ? 'border-border-subtle bg-app'
                        : 'border-border-subtle/50 bg-app/40 opacity-60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-fg cursor-pointer">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={(e) =>
                            updateItem(item.tempId, { selected: e.target.checked })
                          }
                          className="h-4 w-4 accent-[var(--accent-primary)]"
                        />
                        <span>Incluir lançamento</span>
                      </label>

                      <div className="flex items-center gap-2">
                        {item.isPossibleDuplicate && (
                          <span
                            title={item.duplicateReason}
                            className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-400"
                          >
                            <span className="material-symbols-outlined text-[13px]">
                              warning
                            </span>
                            Possível duplicidade
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => removeItem(item.tempId)}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          title="Remover linha"
                        >
                          <span className="material-symbols-outlined text-[15px]">delete</span>
                          Remover
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      <div className="sm:col-span-2">
                        <label className="text-[10px] font-semibold uppercase text-fg-muted block mb-1">
                          Descrição
                        </label>
                        <input
                          type="text"
                          value={item.description}
                          onChange={(e) =>
                            updateItem(item.tempId, { description: e.target.value })
                          }
                          className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] font-semibold uppercase text-fg-muted block mb-1">
                          Valor (R$)
                        </label>
                        <input
                          type="text"
                          value={amountDrafts[item.tempId] ?? centsToInput(item.amountCents)}
                          onChange={(e) => {
                            const val = e.target.value;
                            setAmountDrafts((prev) => ({ ...prev, [item.tempId]: val }));
                            const cents = parseBRLInputToCents(val);
                            if (cents > 0) {
                              updateItem(item.tempId, { amountCents: cents });
                            }
                          }}
                          className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] font-semibold uppercase text-fg-muted block mb-1">
                          Data
                        </label>
                        <input
                          type="date"
                          value={item.date}
                          onChange={(e) =>
                            updateItem(item.tempId, { date: e.target.value })
                          }
                          className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] font-semibold uppercase text-fg-muted block mb-1">
                          Tipo
                        </label>
                        <select
                          value={item.type}
                          onChange={(e) => {
                            const nextType = e.target.value as FinanceTransactionKind;
                            const firstCat =
                              categories.find((c) => c.kind === nextType)?.id ?? null;
                            updateItem(item.tempId, {
                              type: nextType,
                              categoryId: firstCat,
                              destinationAccountId:
                                nextType === 'transfer'
                                  ? activeAccounts.find((a) => a.id !== item.accountId)?.id ??
                                    null
                                  : null,
                            });
                          }}
                          className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg"
                        >
                          <option value="expense">Despesa</option>
                          <option value="income">Receita</option>
                          <option value="transfer">Transferência</option>
                        </select>
                      </div>

                      <div>
                        <label className="text-[10px] font-semibold uppercase text-fg-muted block mb-1">
                          Conta
                        </label>
                        <select
                          value={item.accountId}
                          onChange={(e) =>
                            updateItem(item.tempId, { accountId: e.target.value })
                          }
                          className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg"
                        >
                          {activeAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {item.type === 'transfer' && (
                        <div>
                          <label className="text-[10px] font-semibold uppercase text-fg-muted block mb-1">
                            Conta Destino
                          </label>
                          <select
                            value={item.destinationAccountId ?? ''}
                            onChange={(e) =>
                              updateItem(item.tempId, {
                                destinationAccountId: e.target.value || null,
                              })
                            }
                            className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg"
                          >
                            <option value="">Selecione...</option>
                            {activeAccounts
                              .filter((a) => a.id !== item.accountId)
                              .map((acc) => (
                                <option key={acc.id} value={acc.id}>
                                  {acc.name}
                                </option>
                              ))}
                          </select>
                        </div>
                      )}

                      <div>
                        <label className="text-[10px] font-semibold uppercase text-fg-muted block mb-1">
                          Categoria
                        </label>
                        <select
                          value={item.categoryId ?? ''}
                          onChange={(e) =>
                            updateItem(item.tempId, {
                              categoryId: e.target.value || null,
                            })
                          }
                          className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg"
                        >
                          <option value="">Sem categoria</option>
                          {compatibleCategories.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-[10px] font-semibold uppercase text-fg-muted block mb-1">
                          Dimensão
                        </label>
                        <select
                          value={item.dimensao}
                          onChange={(e) =>
                            updateItem(item.tempId, { dimensao: e.target.value })
                          }
                          className="w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-fg"
                        >
                          <option value="pessoal">Pessoal</option>
                          {dimensions.map((d) => (
                            <option key={d.id || d.value} value={d.value}>
                              {d.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-5 py-3.5 bg-app/50">
          {step === 'staging' ? (
            <button
              type="button"
              onClick={() => {
                setStep('upload');
                setStagedItems([]);
              }}
              disabled={isSaving}
              className="rounded-xl border border-border-subtle bg-surface px-3.5 py-2 text-xs font-semibold text-fg-secondary hover:text-fg cursor-pointer"
            >
              Voltar aos prints
            </button>
          ) : (
            <span className="text-[11px] text-fg-muted">
              {isCompressing ? 'Comprimindo imagens...' : 'Pronto para extração com Gemini'}
            </span>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleClose}
              disabled={isAnalyzing || isSaving}
              className="rounded-xl px-4 py-2 text-xs font-semibold text-fg-muted hover:text-fg cursor-pointer"
            >
              Cancelar
            </button>

            {step === 'upload' ? (
              <button
                type="button"
                onClick={handleAnalyze}
                disabled={
                  images.length === 0 ||
                  isCompressing ||
                  isAnalyzing ||
                  activeAccounts.length === 0
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-xs font-bold text-[var(--on-accent-primary)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">auto_awesome</span>
                {isAnalyzing ? 'Analisando...' : 'Extrair Movimentações'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSaveBatch}
                disabled={selectedItems.length === 0 || isSaving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-xs font-bold text-[var(--on-accent-primary)] hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <span className="material-symbols-outlined text-[16px]">check</span>
                {isSaving
                  ? 'Salvando...'
                  : `Salvar ${selectedItems.length} lançamento(s)`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_NOTEBOOK_EXPORT_OPTIONS,
  NOTEBOOK_EXPORT_THEMES,
  generateNotebookMarkdown,
  generateNotebookPlainText,
  resolveNotebookThemePalette,
  type NotebookExportFormat,
  type NotebookExportOptions,
  type NotebookExportPayload,
  type NotebookExportThemeId,
} from '@/lib/notebooks/notebook-exporter';

export interface NotebookExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  payload: NotebookExportPayload;
  isOrganizationScope?: boolean;
  defaultFormat?: NotebookExportFormat;
  defaultThemeId?: NotebookExportThemeId;
}

const FORMAT_OPTIONS: readonly { id: NotebookExportFormat; label: string; ext: string }[] = [
  { id: 'pdf', label: 'PDF Vetorial', ext: '.pdf' },
  { id: 'markdown', label: 'Markdown', ext: '.md' },
  { id: 'txt', label: 'Texto puro', ext: '.txt' },
];

const CHECKBOX_OPTIONS: readonly {
  key: keyof Pick<
    NotebookExportOptions,
    | 'includeCover'
    | 'includeDate'
    | 'includeDimensions'
    | 'includeTags'
    | 'includeLinks'
    | 'includeAttachments'
  >;
  label: string;
}[] = [
  { key: 'includeCover', label: 'Capa do caderno' },
  { key: 'includeDate', label: 'Data e autor' },
  { key: 'includeDimensions', label: 'Dimensões' },
  { key: 'includeTags', label: 'Tags' },
  { key: 'includeLinks', label: 'Vínculos (tarefas/projetos)' },
  { key: 'includeAttachments', label: 'Anexos' },
];

function formatPreviewDate(rawDate: string): string {
  if (!rawDate) return '';
  const parsed = new Date(rawDate);
  if (Number.isNaN(parsed.getTime())) return rawDate;
  return parsed.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatPreviewBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function NotebookExportModal({
  isOpen,
  onClose,
  payload,
  isOrganizationScope,
  defaultFormat = 'pdf',
  defaultThemeId = 'editorial_light',
}: NotebookExportModalProps) {
  const hasOrgScope = Boolean(isOrganizationScope ?? payload.organizationName);

  const [format, setFormat] = useState<NotebookExportFormat>(defaultFormat);
  const [options, setOptions] = useState<NotebookExportOptions>(() => ({
    ...DEFAULT_NOTEBOOK_EXPORT_OPTIONS,
    themeId: defaultThemeId === 'org_dynamic' && !hasOrgScope ? 'editorial_light' : defaultThemeId,
  }));
  const [isExporting, setIsExporting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isExporting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isExporting, onClose]);

  useEffect(() => {
    if (isOpen) {
      setFeedback(null);
    }
  }, [isOpen]);

  const availableThemes = useMemo(
    () =>
      NOTEBOOK_EXPORT_THEMES.filter((theme) => !theme.requiresOrgScope || hasOrgScope),
    [hasOrgScope]
  );

  const activePalette = useMemo(
    () =>
      resolveNotebookThemePalette(options.themeId, {
        orgAccentColor: payload.orgAccentColor,
        orgName: payload.organizationName,
        customColors: options.customColors,
      }),
    [options.themeId, options.customColors, payload.orgAccentColor, payload.organizationName]
  );

  const textPreview = useMemo(() => {
    if (format === 'markdown') {
      return generateNotebookMarkdown(payload, options);
    }
    if (format === 'txt') {
      return generateNotebookPlainText(payload, options);
    }
    return '';
  }, [format, payload, options]);

  if (!isOpen) return null;

  const toggleOption = (
    key: (typeof CHECKBOX_OPTIONS)[number]['key']
  ) => {
    setOptions((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleDownload = async () => {
    setIsExporting(true);
    setFeedback(null);
    try {
      const { exportNotebook } = await import('@/lib/notebooks/notebook-exporter');
      await exportNotebook(payload, format, options);
      setFeedback({
        type: 'success',
        message: 'Arquivo gerado e download iniciado com sucesso.',
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Falha ao exportar caderno.';
      setFeedback({ type: 'error', message: msg });
    } finally {
      setIsExporting(false);
    }
  };

  const previewEntries = payload.entries.slice(0, 4);
  const hasMoreEntries = payload.entries.length > previewEntries.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="notebook-export-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isExporting) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="min-w-0">
            <h2 id="notebook-export-title" className="truncate text-lg font-semibold">
              Exportar Caderno
            </h2>
            <p className="truncate text-xs text-[var(--text-muted)]">
              {payload.notebookTitle} • {payload.entries.length}{' '}
              {payload.entries.length === 1 ? 'registro' : 'registros'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            aria-label="Fechar modal de exportação"
            className="rounded-lg p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Corpo responsivo: controles à esquerda, preview à direita (ou abaixo em mobile) */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
          {/* Painel de Controles */}
          <div className="w-full space-y-5 border-b border-[var(--border-subtle)] p-5 lg:w-[44%] lg:overflow-y-auto lg:border-b-0 lg:border-r">
            {/* Formato */}
            <div>
              <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Formato de arquivo
              </label>
              <div className="grid grid-cols-3 gap-2">
                {FORMAT_OPTIONS.map((item) => {
                  const active = format === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setFormat(item.id)}
                      className={`flex flex-col items-center justify-center rounded-xl border px-3 py-2.5 text-center transition ${
                        active
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10 text-[var(--text-primary)] ring-1 ring-[var(--accent-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <span className="text-sm font-medium">{item.label}</span>
                      <span className="text-[11px] text-[var(--text-muted)]">{item.ext}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Tema Visual (relevante sobretudo para PDF, mas reflete na escolha ativa) */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <label className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Tema visual {format !== 'pdf' && '(aplicado ao PDF)'}
                </label>
                <span className="rounded-full border border-[var(--border-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                  WCAG AA {activePalette.contrastRatio}:1
                </span>
              </div>
              <div className="space-y-2">
                {availableThemes.map((theme) => {
                  const selected = options.themeId === theme.id;
                  const swatchAccent =
                    theme.id === 'org_dynamic' && payload.orgAccentColor
                      ? payload.orgAccentColor
                      : theme.previewColors.accent;
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      onClick={() =>
                        setOptions((prev) => ({ ...prev, themeId: theme.id }))
                      }
                      className={`flex w-full items-start gap-3 rounded-xl border p-2.5 text-left transition ${
                        selected
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10 ring-1 ring-[var(--accent-primary)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)]'
                      }`}
                    >
                      <div
                        className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
                        style={{
                          backgroundColor: theme.previewColors.bg,
                          borderColor: swatchAccent,
                          backgroundImage: theme.previewColors.lined
                            ? 'repeating-linear-gradient(transparent, transparent 5px, #CBD5E1 5px, #CBD5E1 6px)'
                            : undefined,
                        }}
                      >
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: swatchAccent }}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium text-[var(--text-primary)]">
                          {theme.label}
                        </div>
                        <div className="line-clamp-2 text-xs text-[var(--text-muted)]">
                          {theme.description}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Opções / Checkboxes */}
            <div>
              <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Elementos incluídos
              </label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
                {CHECKBOX_OPTIONS.map((item) => (
                  <label
                    key={item.key}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm transition hover:bg-[var(--bg-hover)]"
                  >
                    <input
                      type="checkbox"
                      checked={options[item.key]}
                      onChange={() => toggleOption(item.key)}
                      className="h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent-primary)]"
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>

          {/* Painel de Preview em Tempo Real */}
          <div className="flex min-h-[340px] flex-1 flex-col bg-[var(--bg-app)] p-5 lg:overflow-y-auto">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Preview em tempo real ({format.toUpperCase()})
              </span>
              {format === 'pdf' && (
                <span className="text-xs text-[var(--text-muted)]">
                  A4 Vetorial • {availableThemes.find((t) => t.id === options.themeId)?.label}
                </span>
              )}
            </div>

            {format === 'pdf' ? (
              <div className="space-y-4">
                {/* Preview da Capa */}
                {options.includeCover && (
                  <div
                    className="relative overflow-hidden rounded-xl border p-6 shadow-md"
                    style={{
                      backgroundColor: activePalette.background,
                      color: activePalette.text,
                      borderColor: activePalette.border,
                    }}
                  >
                    {options.themeId === 'institutional_report' ? (
                      <div
                        className="-mx-6 -mt-6 mb-5 px-6 py-4"
                        style={{
                          backgroundColor: activePalette.accent,
                          color: activePalette.onAccent,
                        }}
                      >
                        <div className="text-[11px] font-bold uppercase tracking-wider">
                          {payload.scopeLabel}
                        </div>
                        {payload.organizationName && (
                          <div className="text-xs opacity-90">{payload.organizationName}</div>
                        )}
                      </div>
                    ) : (
                      <div
                        className="absolute inset-y-0 left-0 w-2"
                        style={{ backgroundColor: activePalette.accent }}
                      />
                    )}

                    <div className={options.themeId === 'institutional_report' ? '' : 'pl-3'}>
                      {options.themeId !== 'institutional_report' && (
                        <div
                          className="mb-2 text-[11px] font-bold uppercase tracking-wider"
                          style={{ color: activePalette.accent }}
                        >
                          {payload.scopeLabel}
                        </div>
                      )}
                      <h3 className="text-xl font-bold leading-tight">
                        {payload.notebookTitle || 'Caderno sem título'}
                      </h3>
                      {payload.notebookDescription?.trim() && (
                        <p
                          className="mt-2 text-sm"
                          style={{ color: activePalette.muted }}
                        >
                          {payload.notebookDescription}
                        </p>
                      )}
                      <div
                        className="mt-4 rounded-lg border px-3.5 py-2.5 text-xs"
                        style={{
                          backgroundColor: activePalette.surface,
                          borderColor: activePalette.border,
                        }}
                      >
                        <div className="font-semibold">
                          Registros incluídos: {payload.entries.length}
                        </div>
                        <div style={{ color: activePalette.muted }}>
                          Exportado em {new Date().toLocaleDateString('pt-BR')} • Aurtistic
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Preview das Páginas de Conteúdo */}
                <div
                  className="relative overflow-hidden rounded-xl border p-6 shadow-md"
                  style={{
                    backgroundColor: activePalette.background,
                    color: activePalette.text,
                    borderColor: activePalette.border,
                    backgroundImage:
                      options.themeId === 'lined_notebook'
                        ? `repeating-linear-gradient(to bottom, transparent, transparent 25px, ${
                            activePalette.lineColor || activePalette.border
                          } 25px, ${activePalette.lineColor || activePalette.border} 26px)`
                        : undefined,
                  }}
                >
                  {options.themeId === 'lined_notebook' && (
                    <div
                      className="pointer-events-none absolute inset-y-0 left-5 w-[1.5px]"
                      style={{ backgroundColor: activePalette.accent }}
                    />
                  )}
                  {options.themeId === 'institutional_report' && (
                    <div
                      className="absolute inset-x-0 top-0 h-1.5"
                      style={{ backgroundColor: activePalette.accent }}
                    />
                  )}

                  <div className={options.themeId === 'lined_notebook' ? 'pl-4' : ''}>
                    {!options.includeCover && (
                      <div
                        className="mb-4 border-b pb-3"
                        style={{ borderColor: activePalette.border }}
                      >
                        <div
                          className="text-[10px] font-bold uppercase tracking-wider"
                          style={{ color: activePalette.accent }}
                        >
                          {payload.scopeLabel}
                        </div>
                        <div className="text-base font-bold">
                          {payload.notebookTitle || 'Caderno sem título'}
                        </div>
                      </div>
                    )}

                    {previewEntries.length === 0 ? (
                      <p className="text-sm italic" style={{ color: activePalette.muted }}>
                        Nenhum registro encontrado neste caderno.
                      </p>
                    ) : (
                      <div className="space-y-5">
                        {previewEntries.map((entry, idx) => (
                          <article
                            key={entry.id}
                            className={
                              idx < previewEntries.length - 1
                                ? 'border-b pb-4'
                                : ''
                            }
                            style={{ borderColor: activePalette.border }}
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className="inline-block h-3.5 w-1 rounded-sm"
                                style={{ backgroundColor: activePalette.accent }}
                              />
                              <h4 className="text-sm font-bold">
                                {entry.title || `Registro #${idx + 1}`}
                              </h4>
                            </div>

                            {((options.includeDate && entry.entryDate) ||
                              entry.authorName ||
                              (options.includeDimensions && entry.dimensions?.length)) && (
                              <div
                                className="mt-1 flex flex-wrap gap-x-2 text-[11px]"
                                style={{ color: activePalette.muted }}
                              >
                                {options.includeDate && entry.entryDate && (
                                  <span>{formatPreviewDate(entry.entryDate)}</span>
                                )}
                                {entry.authorName && <span>• {entry.authorName}</span>}
                                {options.includeDimensions &&
                                  entry.dimensions &&
                                  entry.dimensions.length > 0 && (
                                    <span>• Dimensões: {entry.dimensions.join(', ')}</span>
                                  )}
                              </div>
                            )}

                            {options.includeTags && entry.tags && entry.tags.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {entry.tags.map((tag) => (
                                  <span
                                    key={tag.name}
                                    className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                                    style={{
                                      backgroundColor: activePalette.surface,
                                      color: activePalette.accent,
                                      border: `1px solid ${activePalette.border}`,
                                    }}
                                  >
                                    #{tag.name}
                                  </span>
                                ))}
                              </div>
                            )}

                            <p className="mt-2 whitespace-pre-line text-xs leading-relaxed">
                              {entry.content || 'Sem conteúdo.'}
                            </p>

                            {options.includeLinks && entry.links && entry.links.length > 0 && (
                              <div
                                className="mt-2 text-[11px]"
                                style={{ color: activePalette.muted }}
                              >
                                <span className="font-semibold">Vínculos: </span>
                                {entry.links
                                  .map(
                                    (l) =>
                                      `[${l.type === 'task' ? 'Tarefa' : 'Projeto'}] ${l.label}`
                                  )
                                  .join(' • ')}
                              </div>
                            )}

                            {options.includeAttachments &&
                              entry.attachments &&
                              entry.attachments.length > 0 && (
                                <div
                                  className="mt-1 text-[11px]"
                                  style={{ color: activePalette.muted }}
                                >
                                  <span className="font-semibold">Anexos: </span>
                                  {entry.attachments
                                    .map((a) =>
                                      a.size ? `${a.name} (${formatPreviewBytes(a.size)})` : a.name
                                    )
                                    .join(', ')}
                                </div>
                              )}
                          </article>
                        ))}

                        {hasMoreEntries && (
                          <div
                            className="pt-1 text-center text-[11px] italic"
                            style={{ color: activePalette.muted }}
                          >
                            + {payload.entries.length - previewEntries.length} registro(s) adicional(is) no PDF exportado
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <pre className="flex-1 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 font-mono text-xs leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap">
                {textPreview}
              </pre>
            )}
          </div>
        </div>

        {/* Rodapé */}
        <div className="flex flex-col gap-3 border-t border-[var(--border-subtle)] px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-h-[20px] text-xs">
            {feedback && (
              <span
                className={
                  feedback.type === 'success'
                    ? 'font-medium text-emerald-400'
                    : 'font-medium text-rose-400'
                }
              >
                {feedback.message}
              </span>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isExporting}
              className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-sm font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-hover)] disabled:opacity-50"
            >
              Fechar
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={isExporting}
              className="inline-flex items-center gap-2 rounded-xl bg-[var(--accent-primary)] px-4 py-2 text-sm font-semibold text-[var(--on-accent-primary)] transition hover:bg-[var(--accent-primary-hover)] disabled:opacity-60"
            >
              {isExporting ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  Exportando...
                </>
              ) : (
                <>
                  <svg
                    className="h-4 w-4"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5 5-5M12 15V3"
                    />
                  </svg>
                  Baixar {format.toUpperCase()}
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default NotebookExportModal;

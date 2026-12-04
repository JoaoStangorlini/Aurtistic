// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useMemo, useState } from 'react';
import { useStudioHostAdapter } from '../host-adapter';
import {
  exportSummaryCardPdf,
  exportSummaryCardPng,
  type SummaryCardColors,
  type SummaryCardExportInput,
  type SummaryCardStats,
} from '../lib/summary-card-exporter';
import type {
  StudioProject,
  StudioProjectSummaryBlocksConfig,
  StudioProjectSummaryConfig,
} from '../types/studio-projects';
import { STUDIO_PHASE_HUMAN_COPY, STUDIO_PROJECT_TYPE_LABELS } from './StudioModeContext';

const DEFAULT_VISIBLE_BLOCKS: StudioProjectSummaryBlocksConfig = {
  description: true,
  objectives: true,
  methodology: true,
  targetAudience: true,
  tags: true,
  stats: true,
  qrCode: true,
};

const BLOCK_TOGGLE_OPTIONS: Array<{
  key: keyof StudioProjectSummaryBlocksConfig;
  label: string;
}> = [
  { key: 'description', label: 'Resumo / Descrição' },
  { key: 'objectives', label: 'Objetivos' },
  { key: 'methodology', label: 'Metodologia' },
  { key: 'targetAudience', label: 'Público-alvo' },
  { key: 'tags', label: 'Tags' },
  { key: 'stats', label: 'Métricas' },
  { key: 'qrCode', label: 'QR Code / Link' },
];

export interface StudioProjectSummaryBuilderProps {
  project: StudioProject;
  organizationName?: string | null;
  stats?: SummaryCardStats;
  shareUrl?: string | null;
  isOpen?: boolean;
  onClose?: () => void;
}

const DEFAULT_HEX_COLORS: SummaryCardColors = {
  backgroundHex: '#0f0b1a',
  surfaceHex: '#19132b',
  primaryHex: '#8b5cf6',
  secondaryHex: '#eab308',
  textHex: '#f8fafc',
  mutedHex: '#94a3b8',
};

function sanitizeHexColor(value: string | undefined, fallback: string): string {
  const raw = String(value ?? '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(raw) ? raw : fallback;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  if (typeof URL === 'undefined' || typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function StudioProjectSummaryBuilder({
  project,
  organizationName,
  stats,
  shareUrl,
  isOpen = true,
  onClose,
}: StudioProjectSummaryBuilderProps) {
  const adapter = useStudioHostAdapter();
  const [exporting, setExporting] = useState<'png' | 'pdf' | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [creatingLink, setCreatingLink] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [generatedShareUrl, setGeneratedShareUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [visibleBlocks, setVisibleBlocks] = useState<StudioProjectSummaryBlocksConfig>(() => ({
    ...DEFAULT_VISIBLE_BLOCKS,
    ...(project.summary_config?.visibleBlocks ?? {}),
  }));

  const effectiveShareUrl = generatedShareUrl ?? shareUrl ?? null;

  const colors = useMemo<SummaryCardColors>(() => {
    const resolved = adapter.brand.resolvedBrandColors;
    return {
      backgroundHex: sanitizeHexColor(resolved?.backgroundHex, DEFAULT_HEX_COLORS.backgroundHex),
      surfaceHex: sanitizeHexColor(resolved?.surfaceHex, DEFAULT_HEX_COLORS.surfaceHex),
      primaryHex: sanitizeHexColor(resolved?.primaryHex, DEFAULT_HEX_COLORS.primaryHex),
      secondaryHex: sanitizeHexColor(resolved?.secondaryHex, DEFAULT_HEX_COLORS.secondaryHex),
      textHex: sanitizeHexColor(resolved?.textHex, DEFAULT_HEX_COLORS.textHex),
      mutedHex: sanitizeHexColor(resolved?.mutedHex, DEFAULT_HEX_COLORS.mutedHex),
    };
  }, [adapter.brand.resolvedBrandColors]);

  const exportInput = useMemo<SummaryCardExportInput>(() => {
    const projectTypeLabel =
      STUDIO_PROJECT_TYPE_LABELS[project.project_type] || project.project_type;
    const phaseLabel =
      project.phase === 'arquivado'
        ? 'Arquivado'
        : STUDIO_PHASE_HUMAN_COPY[project.phase]?.complexTitle || project.phase;

    return {
      projectTitle: project.title,
      organizationName: organizationName ?? null,
      projectTypeLabel,
      phaseLabel,
      summary: visibleBlocks.description ? (project.summary ?? null) : null,
      objectives: visibleBlocks.objectives
        ? [
            project.objectives_markdown,
            visibleBlocks.methodology ? project.methodology_markdown : null,
          ]
            .filter(Boolean)
            .join('\n\n') || null
        : visibleBlocks.methodology
          ? project.methodology_markdown || null
          : null,
      targetAudience: visibleBlocks.targetAudience ? (project.target_audience ?? null) : null,
      tags: visibleBlocks.tags && Array.isArray(project.tags) ? project.tags : [],
      stats: visibleBlocks.stats ? stats : undefined,
      shareUrl: visibleBlocks.qrCode ? effectiveShareUrl : null,
      updatedAt: project.updated_at,
      colors,
    };
  }, [project, organizationName, stats, effectiveShareUrl, colors, visibleBlocks]);

  if (!isOpen) return null;

  const baseSlug = (project.title || 'projeto-studio')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const handleExportPng = async () => {
    setExporting('png');
    setError(null);
    try {
      const blob = await exportSummaryCardPng(exportInput);
      triggerBlobDownload(blob, `${baseSlug || 'card-resumo'}.png`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao exportar PNG.');
    } finally {
      setExporting(null);
    }
  };

  const handleExportPdf = async () => {
    setExporting('pdf');
    setError(null);
    try {
      const blob = await exportSummaryCardPdf(exportInput);
      triggerBlobDownload(blob, `${baseSlug || 'card-resumo'}.pdf`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao exportar PDF.');
    } finally {
      setExporting(null);
    }
  };

  const handleSaveConfig = async () => {
    setSavingConfig(true);
    setError(null);
    setSavedNotice(null);
    const nextConfig: StudioProjectSummaryConfig = { visibleBlocks };
    const res = await adapter.projects.updateMeta({
      projectId: project.id,
      summaryConfig: nextConfig,
    });
    setSavingConfig(false);
    if (!res.ok) {
      setError(res.error || 'Falha ao salvar configuração do Card Resumo.');
      return;
    }
    setSavedNotice('Configuração do card salva no projeto.');
    setTimeout(() => setSavedNotice(null), 2500);
  };

  const handleGenerateSummaryLink = async () => {
    if (!adapter.shares?.createShare) return;
    setCreatingLink(true);
    setError(null);
    setSavedNotice(null);
    const res = await adapter.shares.createShare({
      projectId: project.id,
      permissionLevel: 'read',
      allowedParts: ['summary'],
      label: 'Card Resumo',
    });
    setCreatingLink(false);
    if (!res.ok || !res.share) {
      setError(res.error || 'Falha ao gerar link do resumo.');
      return;
    }
    const base = typeof window !== 'undefined' ? window.location.origin : '';
    const url = `${base}/studio/share/${res.share.token}`;
    setGeneratedShareUrl(url);
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(url);
        setSavedNotice('Link do resumo gerado e copiado!');
        setTimeout(() => setSavedNotice(null), 3000);
        return;
      } catch {
        // segue sem clipboard
      }
    }
    setSavedNotice('Link do resumo gerado.');
  };

  const statBadges: Array<{ label: string; value: string }> = [];
  if (typeof stats?.documentsCount === 'number') {
    statBadges.push({ label: 'Docs', value: String(stats.documentsCount) });
  }
  if (typeof stats?.scriptWordsCount === 'number') {
    statBadges.push({ label: 'Palavras', value: String(stats.scriptWordsCount) });
  }
  if (typeof stats?.avScenesCount === 'number') {
    statBadges.push({ label: 'Cenas A/V', value: String(stats.avScenesCount) });
  }
  if (typeof stats?.canvasSlidesCount === 'number') {
    statBadges.push({ label: 'Slides', value: String(stats.canvasSlidesCount) });
  }

  const content = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-fg">Card Resumo do Projeto</h3>
          <p className="text-[11px] text-fg-muted">
            Prévia com cores da organização e exportação vetorial / Canvas 2D.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => void handleExportPng()}
            className="px-3 py-1.5 rounded-xl bg-accent-primary text-on-accent-primary text-xs font-bold cursor-pointer disabled:opacity-45"
          >
            {exporting === 'png' ? 'Gerando PNG...' : 'Exportar PNG'}
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => void handleExportPdf()}
            className="px-3 py-1.5 rounded-xl border border-border-subtle bg-surface text-fg text-xs font-bold hover:border-accent-primary cursor-pointer disabled:opacity-45"
          >
            {exporting === 'pdf' ? 'Gerando PDF...' : 'Exportar PDF'}
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1.5 rounded-xl border border-border-subtle text-xs text-fg-muted hover:text-fg cursor-pointer"
            >
              Fechar
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 text-xs text-rose-700 dark:text-rose-200">
          {error}
        </div>
      )}

      {savedNotice && (
        <div className="p-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-200">
          {savedNotice}
        </div>
      )}

      {/* Seletor de blocos estilo /identidade + persistência + link */}
      <div className="rounded-xl border border-border-subtle bg-app p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-fg-muted">
            Blocos visíveis no Card Resumo
          </span>
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              disabled={savingConfig}
              onClick={() => void handleSaveConfig()}
              className="px-2.5 py-1 rounded-lg border border-border-subtle bg-surface text-[11px] font-semibold text-fg hover:border-accent-primary cursor-pointer disabled:opacity-45"
            >
              {savingConfig ? 'Salvando...' : 'Salvar configuração'}
            </button>
            {adapter.shares && (
              <button
                type="button"
                disabled={creatingLink}
                onClick={() => void handleGenerateSummaryLink()}
                className="px-2.5 py-1 rounded-lg border border-accent-primary/40 bg-accent-primary/10 text-[11px] font-semibold text-fg hover:bg-accent-primary/20 cursor-pointer disabled:opacity-45"
              >
                {creatingLink ? 'Gerando...' : effectiveShareUrl ? 'Novo link do resumo' : 'Gerar link do resumo'}
              </button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {BLOCK_TOGGLE_OPTIONS.map((opt) => {
            const active = visibleBlocks[opt.key];
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() =>
                  setVisibleBlocks((prev) => ({ ...prev, [opt.key]: !prev[opt.key] }))
                }
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                  active
                    ? 'border-accent-primary bg-accent-primary/15 text-fg'
                    : 'border-border-subtle bg-surface text-fg-muted opacity-70'
                }`}
              >
                {active ? '✓ ' : ''}{opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Prévia visual usando apenas estilos inline com Hex seguro */}
      <div
        className="rounded-2xl p-4 sm:p-6 shadow-lg"
        style={{ backgroundColor: colors.backgroundHex }}
      >
        <div
          className="rounded-xl p-5 space-y-4 border"
          style={{
            backgroundColor: colors.surfaceHex,
            borderColor: `${colors.primaryHex}55`,
            color: colors.textHex,
          }}
        >
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
            {exportInput.organizationName && (
              <span
                className="px-2.5 py-1 rounded-full"
                style={{
                  backgroundColor: `${colors.primaryHex}26`,
                  color: colors.textHex,
                }}
              >
                {exportInput.organizationName}
              </span>
            )}
            <span
              className="px-2.5 py-1 rounded-full"
              style={{
                backgroundColor: `${colors.secondaryHex}26`,
                color: colors.textHex,
              }}
            >
              {exportInput.projectTypeLabel}
            </span>
            <span
              className="px-2.5 py-1 rounded-full border"
              style={{
                borderColor: `${colors.mutedHex}55`,
                color: colors.mutedHex,
              }}
            >
              {exportInput.phaseLabel}
            </span>
          </div>

          <h4 className="text-xl font-bold leading-tight" style={{ color: colors.textHex }}>
            {exportInput.projectTitle || 'Projeto sem título'}
          </h4>

          {exportInput.summary && (
            <div className="space-y-1">
              <div
                className="text-[10px] font-bold uppercase tracking-wider"
                style={{ color: colors.mutedHex }}
              >
                Resumo
              </div>
              <p className="text-xs leading-relaxed line-clamp-4" style={{ color: colors.textHex }}>
                {exportInput.summary}
              </p>
            </div>
          )}

          {exportInput.objectives && (
            <div className="space-y-1">
              <div
                className="text-[10px] font-bold uppercase tracking-wider"
                style={{ color: colors.mutedHex }}
              >
                Objetivos
              </div>
              <p className="text-xs leading-relaxed line-clamp-3" style={{ color: colors.textHex }}>
                {exportInput.objectives}
              </p>
            </div>
          )}

          {statBadges.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              {statBadges.map((item) => (
                <div
                  key={item.label}
                  className="rounded-lg p-2.5 border"
                  style={{
                    backgroundColor: `${colors.backgroundHex}88`,
                    borderColor: `${colors.primaryHex}33`,
                  }}
                >
                  <div
                    className="text-[9px] font-bold uppercase tracking-wider"
                    style={{ color: colors.mutedHex }}
                  >
                    {item.label}
                  </div>
                  <div className="text-sm font-bold mt-0.5" style={{ color: colors.textHex }}>
                    {item.value}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div
            className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t text-[10px]"
            style={{ borderColor: `${colors.mutedHex}33`, color: colors.mutedHex }}
          >
            <span>
              {exportInput.shareUrl
                ? `Compartilhamento: ${exportInput.shareUrl}`
                : 'Aurtistic Studio — Card Resumo'}
            </span>
            {exportInput.updatedAt && (
              <span>Atualizado: {exportInput.updatedAt.slice(0, 10)}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  if (onClose) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
        <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl border border-border-subtle bg-surface p-5 shadow-2xl">
          {content}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-border-subtle bg-surface p-5">
      {content}
    </div>
  );
}

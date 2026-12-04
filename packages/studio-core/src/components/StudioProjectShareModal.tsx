// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { useStudioHostAdapter } from '../host-adapter';
import type {
  StudioProjectShare,
  StudioSharePart,
  StudioSharePermissionLevel,
} from '../types/studio-projects';
import type { StudioProjectSummaryBuilderProps } from './StudioProjectSummaryBuilder';

const StudioProjectSummaryBuilder = lazy(() =>
  import('./StudioProjectSummaryBuilder').then((m) => ({
    default: m.StudioProjectSummaryBuilder,
  }))
);

export interface StudioProjectShareModalProps {
  isOpen: boolean;
  projectId: string;
  projectTitle?: string;
  initialAllowedParts?: StudioSharePart[];
  summaryBuilderProps?: Omit<StudioProjectSummaryBuilderProps, 'isOpen' | 'onClose'>;
  onClose: () => void;
  originUrl?: string;
}

const SHARE_PART_OPTIONS: Array<{ value: StudioSharePart; label: string }> = [
  { value: 'summary', label: 'Resumo' },
  { value: 'script', label: 'Roteiro / Textos' },
  { value: 'script_av', label: 'Roteiro A/V' },
  { value: 'canvas', label: 'Canvas / Slides' },
  { value: 'video', label: 'Vídeo / Timeline' },
];

const PERMISSION_OPTIONS: Array<{
  value: StudioSharePermissionLevel;
  label: string;
  hint: string;
}> = [
  { value: 'read', label: 'Somente leitura', hint: 'Visualização pública das partes liberadas.' },
  { value: 'comment', label: 'Comentar', hint: 'Exige login para publicar comentários.' },
  { value: 'write', label: 'Editar (branch)', hint: 'Exige login; salva em branch shared/<usuário>.' },
];

export function StudioProjectShareModal({
  isOpen,
  projectId,
  projectTitle,
  initialAllowedParts,
  summaryBuilderProps,
  onClose,
  originUrl,
}: StudioProjectShareModalProps) {
  const adapter = useStudioHostAdapter();

  const [modalTab, setModalTab] = useState<'links' | 'summary'>('links');
  const [shares, setShares] = useState<StudioProjectShare[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [permissionLevel, setPermissionLevel] = useState<StudioSharePermissionLevel>('read');
  const [allowedParts, setAllowedParts] = useState<StudioSharePart[]>(
    initialAllowedParts && initialAllowedParts.length > 0
      ? initialAllowedParts
      : ['summary', 'script']
  );
  const [label, setLabel] = useState('');
  const [expiresAt, setExpiresAt] = useState('');

  const loadShares = useCallback(async () => {
    if (!adapter.shares?.listShares) return;
    setLoading(true);
    setError(null);
    const res = await adapter.shares.listShares(projectId);
    setLoading(false);
    if (!res.ok) {
      setError(res.error || 'Não foi possível carregar os links de compartilhamento.');
      return;
    }
    setShares(res.shares ?? []);
  }, [adapter.shares, projectId]);

  useEffect(() => {
    if (isOpen) {
      setModalTab('links');
      if (initialAllowedParts && initialAllowedParts.length > 0) {
        setAllowedParts(initialAllowedParts);
      }
      void loadShares();
    }
  }, [isOpen, loadShares, initialAllowedParts]);

  if (!isOpen) return null;

  const togglePart = (part: StudioSharePart) => {
    setAllowedParts((prev) =>
      prev.includes(part) ? prev.filter((p) => p !== part) : [...prev, part]
    );
  };

  const buildShareUrl = (token: string) => {
    const base =
      originUrl ?? (typeof window !== 'undefined' ? window.location.origin : '');
    return `${base}/studio/share/${token}`;
  };

  const handleCopyUrl = async (share: StudioProjectShare) => {
    const url = buildShareUrl(share.token);
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(url);
        setCopiedId(share.id);
        setTimeout(() => setCopiedId(null), 2000);
        return;
      } catch {
        // fallback below
      }
    }
    setError(`URL: ${url}`);
  };

  const handleCreateShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adapter.shares?.createShare) {
      setError('Adapter de compartilhamento não configurado.');
      return;
    }
    if (allowedParts.length === 0) {
      setError('Selecione ao menos uma parte do projeto para compartilhar.');
      return;
    }

    setBusy(true);
    setError(null);
    const res = await adapter.shares.createShare({
      projectId,
      permissionLevel,
      allowedParts,
      label: label.trim() || null,
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
    });
    setBusy(false);

    if (!res.ok) {
      setError(res.error || 'Falha ao criar link de compartilhamento.');
      return;
    }

    setLabel('');
    setExpiresAt('');
    await loadShares();
  };

  const handleRevoke = async (shareId: string) => {
    if (!adapter.shares?.revokeShare) return;
    setBusy(true);
    setError(null);
    const res = await adapter.shares.revokeShare(shareId);
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Falha ao revogar link.');
      return;
    }
    await loadShares();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-border-subtle bg-surface p-5 text-xs text-fg shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-border-subtle pb-3">
          <div>
            <h2 className="text-base font-bold text-fg">Compartilhar Projeto</h2>
            {projectTitle && (
              <p className="text-[11px] text-fg-muted mt-0.5">{projectTitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg-muted hover:text-fg cursor-pointer"
          >
            Fechar
          </button>
        </div>

        {summaryBuilderProps && (
          <div className="flex items-center gap-1.5 border-b border-border-subtle pb-2.5">
            <button
              type="button"
              onClick={() => setModalTab('links')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border ${
                modalTab === 'links'
                  ? 'border-accent-primary bg-accent-primary/15 text-fg'
                  : 'border-border-subtle text-fg-muted hover:text-fg'
              }`}
            >
              Links Granulares
            </button>
            <button
              type="button"
              onClick={() => setModalTab('summary')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border ${
                modalTab === 'summary'
                  ? 'border-accent-primary bg-accent-primary/15 text-fg'
                  : 'border-border-subtle text-fg-muted hover:text-fg'
              }`}
            >
              Card Resumo (PNG / PDF)
            </button>
          </div>
        )}

        {modalTab === 'summary' && summaryBuilderProps ? (
          <Suspense
            fallback={
              <div className="rounded-xl border border-border-subtle bg-app p-6 text-center text-xs text-fg-muted font-mono animate-pulse">
                Carregando construtor de resumo...
              </div>
            }
          >
            <StudioProjectSummaryBuilder {...summaryBuilderProps} isOpen />
          </Suspense>
        ) : (
          <>

        {error && (
          <div className="p-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200">
            {error}
          </div>
        )}

        {/* Formulário de criação */}
        <form
          onSubmit={handleCreateShare}
          className="space-y-3 rounded-xl border border-border-subtle bg-app p-3.5"
        >
          <div className="font-bold text-fg-secondary uppercase tracking-wider text-[11px]">
            Novo Link de Compartilhamento
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 block">
              <span className="font-semibold text-fg-secondary block">Rótulo (opcional)</span>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Ex.: Revisão cliente, Parceiro..."
                className="w-full px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-fg"
              />
            </label>

            <label className="space-y-1 block">
              <span className="font-semibold text-fg-secondary block">Expira em (opcional)</span>
              <input
                type="datetime-local"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-fg"
              />
            </label>
          </div>

          <div className="space-y-1.5">
            <span className="font-semibold text-fg-secondary block">Nível de permissão</span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {PERMISSION_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setPermissionLevel(opt.value)}
                  className={`p-2 rounded-xl border text-left cursor-pointer transition ${
                    permissionLevel === opt.value
                      ? 'border-accent-primary bg-accent-primary/10 text-fg'
                      : 'border-border-subtle bg-surface text-fg-muted hover:text-fg'
                  }`}
                >
                  <div className="font-bold">{opt.label}</div>
                  <div className="text-[10px] opacity-80 mt-0.5">{opt.hint}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="font-semibold text-fg-secondary block">Partes liberadas</span>
            <div className="flex flex-wrap gap-2">
              {SHARE_PART_OPTIONS.map((part) => {
                const checked = allowedParts.includes(part.value);
                return (
                  <label
                    key={part.value}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                      checked
                        ? 'border-accent-primary bg-accent-primary/10 text-fg font-semibold'
                        : 'border-border-subtle bg-surface text-fg-muted'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePart(part.value)}
                      className="accent-accent-primary"
                    />
                    <span>{part.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy || allowedParts.length === 0}
              className="px-4 py-2 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer disabled:opacity-45"
            >
              {busy ? 'Gerando...' : 'Gerar Link'}
            </button>
          </div>
        </form>

        {/* Lista de links */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-fg-secondary uppercase tracking-wider text-[11px]">
              Links Criados ({shares.length})
            </span>
            {loading && <span className="text-fg-muted font-mono">Carregando...</span>}
          </div>

          {shares.length === 0 && !loading ? (
            <div className="p-4 rounded-xl border border-border-subtle bg-app text-center text-fg-muted">
              Nenhum link de compartilhamento criado ainda.
            </div>
          ) : (
            <div className="space-y-2">
              {shares.map((share) => {
                const isRevoked = Boolean(share.revoked_at);
                return (
                  <div
                    key={share.id}
                    className={`p-3 rounded-xl border border-border-subtle bg-app flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      isRevoked ? 'opacity-55' : ''
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-fg">
                          {share.label || 'Link sem rótulo'}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-surface border border-border-subtle font-mono text-[10px] uppercase">
                          {share.permission_level}
                        </span>
                        {isRevoked && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-500 font-bold text-[10px]">
                            Revogado
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {share.allowed_parts.map((p) => (
                          <span
                            key={p}
                            className="px-1.5 py-0.5 rounded bg-surface border border-border-subtle text-[10px] text-fg-muted font-mono"
                          >
                            {p}
                          </span>
                        ))}
                      </div>
                      <div className="text-[10px] text-fg-muted font-mono truncate">
                        /studio/share/{share.token}
                        {share.expires_at ? ` • Expira: ${share.expires_at.slice(0, 10)}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isRevoked && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleCopyUrl(share)}
                            className="px-2.5 py-1.5 rounded-lg border border-border-subtle bg-surface hover:border-accent-primary font-semibold cursor-pointer"
                          >
                            {copiedId === share.id ? 'Copiado!' : 'Copiar URL'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRevoke(share.id)}
                            className="px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-300 hover:bg-rose-500/10 font-semibold cursor-pointer disabled:opacity-45"
                          >
                            Revogar
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
          </>
        )}
      </div>
    </div>
  );
}

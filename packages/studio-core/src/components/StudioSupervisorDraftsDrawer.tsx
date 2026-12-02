// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState, useEffect, useCallback } from 'react';
import type { StudioDraft } from './types';
import { useStudioHostAdapter, type SupervisedDraftItem } from '../host-adapter';

export interface StudioSupervisorDraftsDrawerProps {
  isOpen: boolean;
  orgSlug: string;
  onClose: () => void;
}

export function StudioSupervisorDraftsDrawer({
  isOpen,
  orgSlug,
  onClose,
}: StudioSupervisorDraftsDrawerProps) {
  const adapter = useStudioHostAdapter();
  const [loading, setLoading] = useState(false);
  const [drafts, setDrafts] = useState<SupervisedDraftItem[]>([]);
  const [selected, setSelected] = useState<SupervisedDraftItem | null>(null);
  const [feedbackText, setFeedbackText] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadSupervised = useCallback(async () => {
    if (!orgSlug) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await adapter.drafts.listSupervised(orgSlug);
      if (!res.ok) {
        setErrorMsg(res.error || 'Acesso restrito ao responsável.');
        setDrafts([]);
      } else {
        setDrafts(Array.isArray(res.drafts) ? res.drafts : []);
      }
    } catch {
      setErrorMsg('Erro de rede ao buscar rascunhos da equipe.');
    } finally {
      setLoading(false);
    }
  }, [orgSlug, adapter]);

  useEffect(() => {
    if (isOpen) void loadSupervised();
  }, [isOpen, loadSupervised]);

  if (!isOpen) return null;

  const handleSendFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected?.dbId || !feedbackText.trim()) return;
    setSending(true);
    try {
      const res = await adapter.drafts.sendFeedback({
        draftId: selected.dbId,
        orgSlug,
        message: feedbackText.trim(),
      });
      if (res.ok && res.feedback) {
        const fb = res.feedback as { id: string; body_markdown: string; created_at: string };
        setFeedbackText('');
        await loadSupervised();
        setSelected((prev) =>
          prev
            ? {
                ...prev,
                feedbacks: [
                  { ...fb, author_name: 'Você' },
                  ...(prev.feedbacks || []),
                ],
              }
            : null
        );
      } else {
        setErrorMsg(res.error || 'Falha ao enviar feedback.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs animate-in fade-in"
    >
      <div className="w-full max-w-xl bg-surface border-l border-border-subtle h-full p-5 flex flex-col gap-4 shadow-2xl text-fg">
        <div className="flex items-center justify-between border-b border-border-subtle pb-3">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[20px] text-emerald-400">visibility</span>
            <div>
              <h3 className="text-sm font-bold uppercase tracking-wider">
                Supervisão de Rascunhos da Equipe
              </h3>
              <p className="text-[11px] text-fg-muted">
                Somente leitura • Envie orientações privadas antes do envio à organização
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-fg-muted hover:text-fg cursor-pointer"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {errorMsg && (
          <div className="px-3 py-2 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-amber-300">
            {errorMsg}
          </div>
        )}

        <div className="flex-1 overflow-y-auto space-y-3 pr-1">
          {loading ? (
            <div className="py-12 text-center text-xs text-fg-muted animate-pulse">
              Carregando rascunhos da equipe...
            </div>
          ) : selected ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="text-xs font-bold text-accent-primary hover:underline cursor-pointer flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[16px]">arrow_back</span>
                  Voltar à lista
                </button>
                <span className="text-[11px] text-fg-muted">Autor: {selected.authorName}</span>
              </div>

              <div className="p-3 rounded-xl border border-border-subtle bg-elevated/40 space-y-1">
                <h4 className="text-sm font-bold">{selected.title || 'Sem título'}</h4>
                <p className="text-[11px] text-fg-muted">
                  Slot {selected.slotIndex} • {(selected as StudioDraft).aspectRatio} •{' '}
                  {selected.slides?.length || 0} tela(s)
                </p>
              </div>

              <form onSubmit={handleSendFeedback} className="space-y-2">
                <label className="text-[11px] font-bold uppercase tracking-wider text-fg-muted block">
                  Enviar feedback ao autor
                </label>
                <textarea
                  value={feedbackText}
                  onChange={(e) => setFeedbackText(e.target.value)}
                  rows={3}
                  placeholder="Sugira ajustes de texto, enquadramento ou identidade visual..."
                  className="w-full rounded-xl border border-border-subtle bg-elevated p-2.5 text-xs outline-none focus:border-accent-primary resize-none"
                />
                <button
                  type="submit"
                  disabled={sending || !feedbackText.trim()}
                  className="px-4 py-2 rounded-xl bg-accent-primary text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
                >
                  {sending ? 'Enviando...' : 'Registrar feedback'}
                </button>
              </form>

              <div className="space-y-2 pt-2 border-t border-border-subtle">
                <span className="text-[11px] font-bold uppercase tracking-wider text-fg-muted block">
                  Orientações registradas ({selected.feedbacks?.length || 0})
                </span>
                {(selected.feedbacks || []).map((fb) => (
                  <div key={fb.id} className="p-2.5 rounded-xl border border-border-subtle bg-elevated/30 text-xs">
                    <div className="flex items-center justify-between text-[10px] text-fg-muted mb-1">
                      <span className="font-bold text-fg">{fb.author_name || 'Responsável'}</span>
                      <span>{new Date(fb.created_at).toLocaleString('pt-BR')}</span>
                    </div>
                    <p className="whitespace-pre-wrap">{fb.body_markdown}</p>
                  </div>
                ))}
              </div>
            </div>
          ) : drafts.length === 0 ? (
            <div className="py-12 text-center text-xs text-fg-muted">
              Nenhum rascunho de membros encontrado nesta organização.
            </div>
          ) : (
            drafts.map((d) => (
              <button
                key={`${d.authorUserId}-${d.slotIndex}-${d.id}`}
                type="button"
                onClick={() => setSelected(d)}
                className="w-full text-left p-3 rounded-xl border border-border-subtle bg-elevated/40 hover:border-accent-primary/50 transition-colors flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold truncate">{d.title || `Rascunho ${d.slotIndex}`}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface border border-border-subtle">
                      {d.aspectRatio}
                    </span>
                  </div>
                  <p className="text-[11px] text-fg-muted mt-0.5">
                    {d.authorName} • Atualizado em {new Date(d.updatedAt).toLocaleString('pt-BR')}
                  </p>
                </div>
                <span className="material-symbols-outlined text-[18px] text-fg-muted">chevron_right</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

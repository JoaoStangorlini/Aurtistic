// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState } from 'react';
import type { StudioDraft } from './types';
import type { OrganizationMember, OrganizationSubteam } from '../types/organizations';
import type { StudioProjectPhase, StudioProjectType } from '../types/studio-projects';

export interface StudioPromoteDraftPayload {
  draft: StudioDraft;
  title: string;
  projectType: StudioProjectType;
  initialPhase: Extract<StudioProjectPhase, 'sugestao' | 'elaboracao' | 'criacao'>;
  subteamId: string | null;
  scriptApproverMemberId: string | null;
  visualApproverMemberId: string | null;
  objectivesMarkdown: string;
  methodologyMarkdown: string;
  initialScript: string;
  releaseDraftSlot: boolean;
}

export interface StudioPromoteDraftModalProps {
  isOpen: boolean;
  draft: StudioDraft | null;
  subteams: OrganizationSubteam[];
  members: OrganizationMember[];
  onClose: () => void;
  onPromote: (payload: StudioPromoteDraftPayload) => Promise<{ ok: boolean; error?: string }>;
}

export function StudioPromoteDraftModal({
  isOpen,
  draft,
  subteams,
  members,
  onClose,
  onPromote,
}: StudioPromoteDraftModalProps) {
  const [title, setTitle] = useState(draft?.title || '');
  const [projectType, setProjectType] = useState<StudioProjectType>(
    draft?.projectMeta?.projectType || 'post'
  );
  const [initialPhase, setInitialPhase] = useState<'sugestao' | 'elaboracao' | 'criacao'>('sugestao');
  const [subteamId, setSubteamId] = useState<string>(draft?.projectMeta?.suggestedSubteamId || '');
  const [scriptApproverId, setScriptApproverId] = useState<string>('');
  const [visualApproverId, setVisualApproverId] = useState<string>('');
  const [objectives, setObjectives] = useState(draft?.projectMeta?.objectivesMarkdown || '');
  const [methodology, setMethodology] = useState(draft?.projectMeta?.methodologyMarkdown || '');
  const [initialScript, setInitialScript] = useState(draft?.projectMeta?.initialScript || '');
  const [releaseSlot, setReleaseSlot] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen || !draft) return null;

  const activeMembers = members.filter((m) => !m.is_placeholder);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setErrorMsg('Informe o título do projeto.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    const res = await onPromote({
      draft,
      title: title.trim(),
      projectType,
      initialPhase,
      subteamId: subteamId || null,
      scriptApproverMemberId: scriptApproverId || null,
      visualApproverMemberId: visualApproverId || null,
      objectivesMarkdown: objectives.trim(),
      methodologyMarkdown: methodology.trim(),
      initialScript: initialScript.trim(),
      releaseDraftSlot: releaseSlot,
    });
    setSubmitting(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Falha ao enviar rascunho para a organização.');
      return;
    }
    onClose();
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs animate-in fade-in"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-2xl bg-surface border border-border-subtle rounded-2xl p-5 space-y-4 shadow-2xl text-fg max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between border-b border-border-subtle pb-3">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[20px] text-amber-500 dark:text-[#FFCC00]">
              send
            </span>
            <h3 className="text-sm font-bold uppercase tracking-wider">
              Enviar Rascunho (Slot {draft.slotIndex}) para a Organização
            </h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-fg-muted hover:text-fg cursor-pointer">
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-red-500/15 border border-red-500/30 text-red-400 text-xs">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="sm:col-span-2">
            <label className="font-bold block mb-1">Título do Projeto</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-app border border-border-subtle text-fg"
            />
          </div>

          <div>
            <label className="font-bold block mb-1">Tipo</label>
            <select
              value={projectType}
              onChange={(e) => setProjectType(e.target.value as StudioProjectType)}
              className="w-full px-3 py-2 rounded-xl bg-app border border-border-subtle text-fg"
            >
              <option value="post">Post / Carrossel</option>
              <option value="roteiro">Roteiro de Vídeo / Reels</option>
              <option value="campanha">Campanha Completa</option>
              <option value="proposta">Proposta / Evento</option>
            </select>
          </div>

          <div>
            <label className="font-bold block mb-1">Fase Inicial</label>
            <select
              value={initialPhase}
              onChange={(e) => setInitialPhase(e.target.value as 'sugestao' | 'elaboracao' | 'criacao')}
              className="w-full px-3 py-2 rounded-xl bg-app border border-border-subtle text-fg"
            >
              <option value="sugestao">1. Sugestão (Padrão)</option>
              <option value="elaboracao">2. Elaboração (Roteiro)</option>
              <option value="criacao">3. Criação (Visual)</option>
            </select>
          </div>

          <div>
            <label className="font-bold block mb-1">Subequipe</label>
            <select
              value={subteamId}
              onChange={(e) => setSubteamId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-app border border-border-subtle text-fg"
            >
              <option value="">Geral da Organização</option>
              {subteams.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="font-bold block mb-1">Aprovador de Roteiro (opcional)</label>
            <select
              value={scriptApproverId}
              onChange={(e) => setScriptApproverId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-app border border-border-subtle text-fg"
            >
              <option value="">Padrão da Subequipe / Cargo</option>
              {activeMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.full_name}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="font-bold block mb-1">Aprovador Final / Post (opcional)</label>
            <select
              value={visualApproverId}
              onChange={(e) => setVisualApproverId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-app border border-border-subtle text-fg"
            >
              <option value="">Padrão do Cargo / Owner</option>
              {activeMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.full_name}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="font-bold block mb-1">Objetivos</label>
            <textarea
              rows={2}
              value={objectives}
              onChange={(e) => setObjectives(e.target.value)}
              placeholder="O que este projeto busca comunicar ou alcançar?"
              className="w-full p-2.5 rounded-xl bg-app border border-border-subtle text-fg"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="font-bold block mb-1">Metodologia Proposta</label>
            <textarea
              rows={2}
              value={methodology}
              onChange={(e) => setMethodology(e.target.value)}
              placeholder="Como será produzido (gravação, referências, formatos)?"
              className="w-full p-2.5 rounded-xl bg-app border border-border-subtle text-fg"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="font-bold block mb-1">Roteiro Inicial (opcional)</label>
            <textarea
              rows={3}
              value={initialScript}
              onChange={(e) => setInitialScript(e.target.value)}
              placeholder="# Roteiro inicial..."
              className="w-full p-2.5 rounded-xl bg-app border border-border-subtle text-fg font-mono"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-fg-secondary cursor-pointer">
          <input
            type="checkbox"
            checked={releaseSlot}
            onChange={(e) => setReleaseSlot(e.target.checked)}
            className="accent-[#FFCC00]"
          />
          <span>Liberar este slot de rascunho após enviar para a organização</span>
        </label>

        <div className="flex justify-end gap-2 pt-2 border-t border-border-subtle">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-border-subtle text-xs font-semibold cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 rounded-xl bg-[#FFCC00] text-black font-bold text-xs cursor-pointer disabled:opacity-50"
          >
            {submitting ? 'Publicando na Organização...' : 'Criar Projeto na Organização'}
          </button>
        </div>
      </form>
    </div>
  );
}

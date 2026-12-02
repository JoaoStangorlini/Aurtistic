// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useStudio } from './StudioContext';
import { StudioPromoteDraftModal, type StudioPromoteDraftPayload } from './StudioPromoteDraftModal';

const StudioSupervisorDraftsDrawer = dynamic(
  () => import('./StudioSupervisorDraftsDrawer').then((m) => m.StudioSupervisorDraftsDrawer),
  { ssr: false }
);

const StudioProjectDriveDrawer = dynamic(
  () => import('./StudioProjectDriveDrawer').then((m) => m.StudioProjectDriveDrawer),
  { ssr: false }
);
import { useStudioHostAdapter } from '../host-adapter';
import type { OrganizationMember, OrganizationSubteam } from '../types/organizations';
import type {
  ProjectVisibility,
  StudioApprovalCapabilities,
  StudioProjectPhase,
  StudioProjectSummary,
  StudioProjectType,
} from '../types/studio-projects';
import type { StudioDraft } from './types';

const PHASE_COLUMNS: Array<{ id: Exclude<StudioProjectPhase, 'arquivado'>; label: string }> = [
  { id: 'sugestao', label: '1. Sugestão' },
  { id: 'elaboracao', label: '2. Elaboração' },
  { id: 'criacao', label: '3. Criação' },
  { id: 'revisao', label: '4. Revisão' },
  { id: 'aprovado', label: '5. Aprovado' },
];

export interface StudioOrgProjectsHubProps {
  organizationId: string;
  orgSlug: string;
  promotingDraft?: StudioDraft | null;
  onClearPromotingDraft?: () => void;
}

export function StudioOrgProjectsHub({
  organizationId,
  orgSlug,
  promotingDraft = null,
  onClearPromotingDraft,
}: StudioOrgProjectsHubProps) {
  const adapter = useStudioHostAdapter();
  const { openProject, deleteDraftSlot } = useStudio();
  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<StudioProjectSummary[]>([]);
  const [subteams, setSubteams] = useState<OrganizationSubteam[]>([]);
  const [members, setMembers] = useState<OrganizationMember[]>([]);
  const [caps, setCaps] = useState<StudioApprovalCapabilities | null>(null);

  const [layout, setLayout] = useState<'kanban' | 'list'>('kanban');
  const [search, setSearch] = useState('');
  const [subteamFilter, setSubteamFilter] = useState('');
  const [onlyPendingApproval, setOnlyPendingApproval] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const [supervisorOpen, setSupervisorOpen] = useState(false);
  const [driveOpen, setDriveOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<StudioProjectType>('post');
  const [newSubteamId, setNewSubteamId] = useState('');
  const [newVisibility, setNewVisibility] = useState<ProjectVisibility>('org');
  const [newObjectives, setNewObjectives] = useState('');
  const [newMethodology, setNewMethodology] = useState('');
  const [creating, setCreating] = useState(false);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    const res = await adapter.projects.list(organizationId);
    if (res.ok) {
      setProjects(res.projects);
      if (res.subteams) setSubteams(res.subteams);
      if (res.members) setMembers(res.members);
      if (res.capabilities !== undefined) setCaps(res.capabilities);
    }
    setLoading(false);
  }, [organizationId, adapter]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (!showArchived && p.phase === 'arquivado') return false;
      if (showArchived && p.phase !== 'arquivado') return false;
      if (subteamFilter && p.subteam_id !== subteamFilter) return false;
      if (q && !p.title.toLowerCase().includes(q)) return false;
      if (onlyPendingApproval && caps) {
        if (p.phase === 'elaboracao') return caps.canApproveScript;
        if (p.phase === 'revisao') return caps.canApproveFinal;
        if (p.phase === 'sugestao') return caps.canApproveIdea;
        return false;
      }
      return true;
    });
  }, [projects, search, subteamFilter, onlyPendingApproval, showArchived, caps]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    if (newVisibility === 'subteam' && !newSubteamId) return;
    setCreating(true);
    const res = await adapter.projects.create({
      organizationId,
      title: newTitle.trim(),
      projectType: newType,
      subteamId: newSubteamId || null,
      visibility: newVisibility,
      objectivesMarkdown: newObjectives,
      methodologyMarkdown: newMethodology,
    });
    setCreating(false);
    if (res.ok && res.project) {
      setCreateOpen(false);
      setNewTitle('');
      setNewObjectives('');
      setNewMethodology('');
      openProject(res.project.id);
    }
  };

  const handlePromoteDraft = async (payload: StudioPromoteDraftPayload) => {
    const res = await adapter.projects.createFromDraft({
      organizationId,
      orgSlug,
      draft: payload.draft,
      title: payload.title,
      projectType: payload.projectType,
      initialPhase: payload.initialPhase,
      subteamId: payload.subteamId,
      scriptApproverMemberId: payload.scriptApproverMemberId,
      visualApproverMemberId: payload.visualApproverMemberId,
      objectivesMarkdown: payload.objectivesMarkdown,
      methodologyMarkdown: payload.methodologyMarkdown,
      initialScript: payload.initialScript,
      releaseDraftSlot: payload.releaseDraftSlot,
    });
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error || 'Falha ao promover rascunho.' };
    }
    if (payload.releaseDraftSlot) {
      deleteDraftSlot(payload.draft.slotIndex);
    }
    onClearPromotingDraft?.();
    openProject(res.project.id);
    return { ok: true };
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-border-subtle">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-[20px] text-[var(--accent-primary-text)]">view_kanban</span>
          <div>
            <h2 className="text-xs sm:text-sm font-black uppercase tracking-wider text-fg">
              Projetos da Organização
            </h2>
            <p className="text-[10px] text-fg-muted">
              Visível para toda a equipe • Da sugestão até a aprovação final
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap text-xs">
          <button
            type="button"
            onClick={() => setDriveOpen(true)}
            className="px-2.5 py-1.5 rounded-xl border border-border-subtle text-fg-secondary hover:text-fg hover:bg-surface-hover font-bold cursor-pointer flex items-center gap-1"
          >
            <span className="material-symbols-outlined text-[15px]">folder_shared</span>
            <span>Drive da Org</span>
          </button>
          {caps?.canViewAllDrafts && (
            <button
              type="button"
              onClick={() => setSupervisorOpen(true)}
              className="px-2.5 py-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold cursor-pointer flex items-center gap-1"
            >
              <span className="material-symbols-outlined text-[15px]">visibility</span>
              <span>Rascunhos da Equipe</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setCreateOpen((v) => !v)}
            className="px-3 py-1.5 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer"
          >
            + Novo Projeto
          </button>
        </div>
      </div>

      {/* Formulário Rápido de Novo Projeto */}
      {createOpen && (
        <form
          onSubmit={handleCreateProject}
          className="py-3 border-b border-border-subtle space-y-2.5 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Título do projeto..."
              className="sm:col-span-2 px-3 py-2 rounded-lg backdrop-card-inner border border-border-subtle text-fg"
            />
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as StudioProjectType)}
              className="px-3 py-2 rounded-lg backdrop-card-inner border border-border-subtle text-fg"
            >
              <option value="post">Post / Carrossel</option>
              <option value="roteiro">Roteiro / Vídeo</option>
              <option value="campanha">Campanha</option>
              <option value="proposta">Proposta</option>
              <option value="texto">Texto / Artigo</option>
              <option value="insta_imagem">Imagem para Instagram</option>
              <option value="insta_carrossel">Carrossel para Instagram</option>
              <option value="poster">Pôster / Cartaz</option>
              <option value="panfleto">Panfleto / Folheto</option>
              <option value="post_hub">Post interativo do HUB</option>
              <option value="video">Vídeo com legenda</option>
              <option value="latex">Material científico (LaTeX)</option>
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <textarea
              rows={2}
              value={newObjectives}
              onChange={(e) => setNewObjectives(e.target.value)}
              placeholder="Objetivos iniciais..."
              className="p-2.5 rounded-lg backdrop-card-inner border border-border-subtle text-fg"
            />
            <textarea
              rows={2}
              value={newMethodology}
              onChange={(e) => setNewMethodology(e.target.value)}
              placeholder="Metodologia proposta..."
              className="p-2.5 rounded-lg backdrop-card-inner border border-border-subtle text-fg"
            />
          </div>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={newSubteamId}
                onChange={(e) => setNewSubteamId(e.target.value)}
                className="px-3 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-fg"
              >
                <option value="">Geral da Organização</option>
                {subteams.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <select
                value={newVisibility}
                onChange={(e) => setNewVisibility(e.target.value as ProjectVisibility)}
                className="px-3 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-fg"
              >
                <option value="org">Visível para toda a org</option>
                <option value="subteam">Apenas a subequipe</option>
                <option value="admin_only">Apenas admins</option>
              </select>
              {newVisibility === 'subteam' && !newSubteamId && (
                <span className="text-warning text-xs">Selecione uma subequipe</span>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-border-subtle text-fg-secondary hover:text-fg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creating || !newTitle.trim()}
                className="px-3.5 py-1.5 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-50"
              >
                {creating ? 'Criando...' : 'Criar Projeto'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar projetos..."
          className="px-3 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-fg flex-1 min-w-[160px]"
        />
        <select
          value={subteamFilter}
          onChange={(e) => setSubteamFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-fg"
        >
          <option value="">Todas Subequipes</option>
          {subteams.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => setOnlyPendingApproval((v) => !v)}
          className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
            onlyPendingApproval
              ? 'border-accent-primary bg-accent-primary/15 text-[var(--accent-primary-text)] font-bold'
              : 'border-border-subtle text-fg-muted hover:text-fg'
          }`}
        >
          Pendentes p/ mim
        </button>
        <button
          type="button"
          onClick={() => setShowArchived((v) => !v)}
          className={`px-2.5 py-1.5 rounded-lg border cursor-pointer ${
            showArchived
              ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold'
              : 'border-border-subtle text-fg-muted hover:text-fg'
          }`}
        >
          Arquivados
        </button>
        <div className="flex rounded-lg border border-border-subtle overflow-hidden">
          <button
            type="button"
            onClick={() => setLayout('kanban')}
            className={`px-2.5 py-1 cursor-pointer ${layout === 'kanban' ? 'bg-accent-primary text-on-accent-primary font-bold' : 'text-fg-muted hover:text-fg'}`}
          >
            Kanban
          </button>
          <button
            type="button"
            onClick={() => setLayout('list')}
            className={`px-2.5 py-1 cursor-pointer ${layout === 'list' ? 'bg-accent-primary text-on-accent-primary font-bold' : 'text-fg-muted hover:text-fg'}`}
          >
            Lista
          </button>
        </div>
      </div>

      {/* Board / Lista */}
      {loading ? (
        <div className="py-6 text-center text-xs text-fg-muted font-mono animate-pulse">
          Carregando projetos da organização...
        </div>
      ) : layout === 'kanban' && !showArchived ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {PHASE_COLUMNS.map((col) => {
            const colItems = filtered.filter((p) => p.phase === col.id);
            return (
              <div
                key={col.id}
                className="border-t border-border-subtle pt-2 space-y-2"
              >
                <div className="flex justify-between items-center pb-1 text-xs font-bold">
                  <span className="text-fg">{col.label}</span>
                  <span className="font-mono text-fg-muted">{colItems.length}</span>
                </div>
                <div className="space-y-1.5">
                  {colItems.length === 0 ? (
                    <div className="text-[11px] text-fg-muted py-2">Vazio</div>
                  ) : (
                    colItems.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => openProject(p.id)}
                        className="w-full text-left p-2.5 rounded-xl backdrop-card-inner border border-border-subtle hover:border-accent-primary hover:bg-surface-hover transition-colors cursor-pointer space-y-1 text-xs"
                      >
                        <div className="font-bold text-fg line-clamp-2">{p.title}</div>
                        <div className="flex justify-between items-center text-[10px] text-fg-muted">
                          <span>{p.subteam_name || 'Geral'}</span>
                          <span>
                            {p.open_branches_count} br • {p.open_comments_count} com
                          </span>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="divide-y divide-border-subtle border-t border-b border-border-subtle">
          {filtered.length === 0 ? (
            <div className="py-4 text-center text-xs text-fg-muted">
              Nenhum projeto encontrado.
            </div>
          ) : (
            filtered.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => openProject(p.id)}
                className="w-full text-left py-2.5 px-1 hover:bg-surface-hover/50 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <span className="font-bold text-fg block truncate">{p.title}</span>
                  <span className="block text-[10px] text-fg-muted">
                    {p.subteam_name || 'Geral'} • {p.open_branches_count} branch(es) • {p.open_comments_count} comentário(s)
                  </span>
                </div>
                <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded border border-border-subtle text-fg-secondary shrink-0">
                  {p.phase}
                </span>
              </button>
            ))
          )}
        </div>
      )}

      <StudioSupervisorDraftsDrawer
        isOpen={supervisorOpen}
        orgSlug={orgSlug}
        onClose={() => setSupervisorOpen(false)}
      />

      <StudioProjectDriveDrawer
        isOpen={driveOpen}
        onClose={() => setDriveOpen(false)}
        organizationId={organizationId}
        orgSlug={orgSlug}
      />

      <StudioPromoteDraftModal
        isOpen={Boolean(promotingDraft)}
        draft={promotingDraft}
        subteams={subteams}
        members={members}
        onClose={() => onClearPromotingDraft?.()}
        onPromote={handlePromoteDraft}
      />
    </div>
  );
}

// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  adminCommentOnProject,
  adminDeleteProject,
  adminSetProjectOwner,
  adminSetProjectPhase,
  listOrgProjectsForAdmin,
  type AdminOrgMemberOption,
  type AdminStudioProjectItem,
  type AdminStudioProjectPhase,
} from '@/app/(dashboard)/admin/actions';

interface StudioProjectsAdminViewProps {
  organizationId: string;
  organizationName: string;
  onStatus?: (msg: { type: 'success' | 'error'; text: string } | null) => void;
}

const PHASE_ORDER: AdminStudioProjectPhase[] = [
  'sugestao',
  'elaboracao',
  'criacao',
  'revisao',
  'aprovado',
  'arquivado',
];

const PHASE_META: Record<
  AdminStudioProjectPhase,
  { label: string; badgeClass: string; next?: AdminStudioProjectPhase }
> = {
  sugestao: {
    label: 'Sugestão',
    badgeClass: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
    next: 'elaboracao',
  },
  elaboracao: {
    label: 'Elaboração',
    badgeClass: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
    next: 'criacao',
  },
  criacao: {
    label: 'Criação',
    badgeClass: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
    next: 'revisao',
  },
  revisao: {
    label: 'Revisão',
    badgeClass: 'bg-purple-500/15 text-purple-400 border-purple-500/30',
    next: 'aprovado',
  },
  aprovado: {
    label: 'Aprovado',
    badgeClass: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
    next: 'arquivado',
  },
  arquivado: {
    label: 'Arquivado',
    badgeClass: 'bg-zinc-500/15 text-zinc-400 border-zinc-500/30',
  },
};

export function StudioProjectsAdminView({
  organizationId,
  organizationName,
  onStatus,
}: StudioProjectsAdminViewProps) {
  const [projects, setProjects] = useState<AdminStudioProjectItem[]>([]);
  const [members, setMembers] = useState<AdminOrgMemberOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyProjectId, setBusyProjectId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [phaseFilter, setPhaseFilter] = useState<AdminStudioProjectPhase | 'all'>('all');

  const [expandedCommentsId, setExpandedCommentsId] = useState<string | null>(null);
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});

  const [fastTrackProject, setFastTrackProject] = useState<AdminStudioProjectItem | null>(null);
  const [fastTrackTargetPhase, setFastTrackTargetPhase] =
    useState<AdminStudioProjectPhase>('aprovado');
  const [fastTrackReason, setFastTrackReason] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<AdminStudioProjectItem | null>(null);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listOrgProjectsForAdmin(organizationId);
      if (!res.ok) {
        onStatus?.({ type: 'error', text: res.error || 'Erro ao carregar projetos.' });
        return;
      }
      setProjects(res.projects ?? []);
      setMembers(res.members ?? []);
    } finally {
      setLoading(false);
    }
  }, [organizationId, onStatus]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (phaseFilter !== 'all' && p.phase !== phaseFilter) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        (p.summary ?? '').toLowerCase().includes(q) ||
        (p.owner_name ?? '').toLowerCase().includes(q) ||
        p.project_type.toLowerCase().includes(q)
      );
    });
  }, [projects, search, phaseFilter]);

  const handleAdvancePhase = async (project: AdminStudioProjectItem) => {
    const nextPhase = PHASE_META[project.phase]?.next;
    if (!nextPhase) return;
    setBusyProjectId(project.id);
    try {
      const res = await adminSetProjectPhase({
        organizationId,
        projectId: project.id,
        phase: nextPhase,
        isOverride: false,
      });
      if (!res.ok) {
        onStatus?.({ type: 'error', text: res.error || 'Erro ao avançar fase.' });
        return;
      }
      onStatus?.({
        type: 'success',
        text: `Projeto "${project.title}" avançado para ${PHASE_META[nextPhase].label}.`,
      });
      await loadProjects();
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleConfirmFastTrack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fastTrackProject) return;
    setBusyProjectId(fastTrackProject.id);
    try {
      const res = await adminSetProjectPhase({
        organizationId,
        projectId: fastTrackProject.id,
        phase: fastTrackTargetPhase,
        isOverride: true,
        reason: fastTrackReason,
      });
      if (!res.ok) {
        onStatus?.({ type: 'error', text: res.error || 'Erro ao aplicar fast-track.' });
        return;
      }
      onStatus?.({
        type: 'success',
        text: `Fast-track aplicado em "${fastTrackProject.title}" → ${PHASE_META[fastTrackTargetPhase].label}.`,
      });
      setFastTrackProject(null);
      setFastTrackReason('');
      await loadProjects();
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleOwnerChange = async (projectId: string, ownerMemberId: string) => {
    setBusyProjectId(projectId);
    try {
      const res = await adminSetProjectOwner({
        organizationId,
        projectId,
        ownerMemberId: ownerMemberId || null,
      });
      if (!res.ok) {
        onStatus?.({ type: 'error', text: res.error || 'Erro ao atualizar responsável.' });
        return;
      }
      onStatus?.({ type: 'success', text: 'Responsável do projeto atualizado.' });
      await loadProjects();
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleAddComment = async (projectId: string) => {
    const content = (commentDrafts[projectId] ?? '').trim();
    if (!content) return;
    setBusyProjectId(projectId);
    try {
      const res = await adminCommentOnProject({
        organizationId,
        projectId,
        content,
      });
      if (!res.ok) {
        onStatus?.({ type: 'error', text: res.error || 'Erro ao enviar comentário.' });
        return;
      }
      setCommentDrafts((prev) => ({ ...prev, [projectId]: '' }));
      await loadProjects();
    } finally {
      setBusyProjectId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyProjectId(deleteTarget.id);
    try {
      const res = await adminDeleteProject({
        organizationId,
        projectId: deleteTarget.id,
      });
      if (!res.ok) {
        onStatus?.({ type: 'error', text: res.error || 'Erro ao excluir projeto.' });
        return;
      }
      onStatus?.({
        type: 'success',
        text: `Projeto "${deleteTarget.title}" excluído permanentemente.`,
      });
      setDeleteTarget(null);
      await loadProjects();
    } finally {
      setBusyProjectId(null);
    }
  };

  return (
    <section className="backdrop-card space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base sm:text-lg font-bold text-fg flex items-center gap-2">
            <span className="material-symbols-rounded text-[18px] text-accent">folder_managed</span>
            Projetos do Studio — {organizationName}
          </h2>
          <p className="text-xs text-fg-secondary">
            Gerencie responsáveis, avance fases no fluxo normal, aplique fast-track administrativo com registro de auditoria ou exclua projetos.
          </p>
        </div>
        <span className="text-xs font-semibold text-fg-secondary">
          {filteredProjects.length} de {projects.length} projeto(s)
        </span>
      </div>

      {/* Filtros */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <span className="material-symbols-rounded text-[15px] text-fg-muted absolute left-2.5 top-1/2 -translate-y-1/2">
            search
          </span>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por título, resumo, tipo ou responsável..."
            className="w-full pl-8 pr-3 py-2 rounded-lg border border-border-subtle bg-surface-1 text-xs text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent"
          />
        </div>
        <select
          value={phaseFilter}
          onChange={(e) => setPhaseFilter(e.target.value as AdminStudioProjectPhase | 'all')}
          className="px-3 py-2 rounded-lg border border-border-subtle bg-surface-1 text-xs text-fg focus:outline-none focus:border-accent"
        >
          <option value="all">Todas as fases</option>
          {PHASE_ORDER.map((phase) => (
            <option key={phase} value={phase}>
              {PHASE_META[phase].label}
            </option>
          ))}
        </select>
      </div>

      {/* Lista */}
      {loading ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-fg-secondary">
          <span className="material-symbols-rounded text-[16px] animate-spin">progress_activity</span>
          Carregando projetos...
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="py-8 text-center text-xs text-fg-secondary border border-dashed border-border-subtle rounded-lg">
          Nenhum projeto encontrado para os filtros selecionados.
        </div>
      ) : (
        <div className="space-y-3">
          {filteredProjects.map((project) => {
            const meta = PHASE_META[project.phase];
            const isBusy = busyProjectId === project.id;
            const commentsOpen = expandedCommentsId === project.id;

            return (
              <div
                key={project.id}
                className="rounded-lg border border-border-subtle bg-surface-1/60 p-3.5 space-y-3"
              >
                <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-fg truncate">{project.title}</h3>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium border border-border-subtle text-fg-secondary">
                        {project.project_type}
                      </span>
                    </div>
                    {project.summary && (
                      <p className="text-xs text-fg-secondary line-clamp-2">{project.summary}</p>
                    )}
                    <p className="text-[11px] text-fg-muted">
                      Atualizado em {new Date(project.updated_at).toLocaleDateString('pt-BR')}
                    </p>
                  </div>

                  {/* Controles */}
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="material-symbols-rounded text-[15px] text-fg-muted">person_check</span>
                      <select
                        value={project.owner_member_id ?? ''}
                        disabled={isBusy}
                        onChange={(e) => handleOwnerChange(project.id, e.target.value)}
                        aria-label={`Responsável por ${project.title}`}
                        className="px-2.5 py-1.5 rounded-lg border border-border-subtle bg-surface-1 text-xs text-fg focus:outline-none focus:border-accent max-w-[190px]"
                      >
                        <option value="">Sem responsável</option>
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.full_name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {meta.next && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleAdvancePhase(project)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-accent/15 text-accent border border-accent/30 text-xs font-semibold hover:bg-accent/25 disabled:opacity-50 cursor-pointer"
                      >
                        <span className="material-symbols-rounded text-[14px]">arrow_forward</span>
                        Avançar ({PHASE_META[meta.next].label})
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setFastTrackProject(project);
                        setFastTrackTargetPhase(project.phase === 'aprovado' ? 'arquivado' : 'aprovado');
                        setFastTrackReason('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-400 text-xs font-semibold hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer"
                    >
                      <span className="material-symbols-rounded text-[14px]">fast_forward</span>
                      Fast-track
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setExpandedCommentsId(commentsOpen ? null : project.id)
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-border-subtle text-xs font-semibold text-fg-secondary hover:text-fg cursor-pointer"
                    >
                      <span className="material-symbols-rounded text-[14px]">chat</span>
                      {project.comments.length}
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setDeleteTarget(project)}
                      aria-label={`Excluir ${project.title}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-500/30 bg-red-500/10 text-red-400 text-xs font-semibold hover:bg-red-500/20 disabled:opacity-50 cursor-pointer"
                    >
                      <span className="material-symbols-rounded text-[14px]">delete</span>
                    </button>
                  </div>
                </div>

                {/* Comentários / Audit Log */}
                {commentsOpen && (
                  <div className="pt-3 border-t border-border-subtle space-y-2.5">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={commentDrafts[project.id] ?? ''}
                        onChange={(e) =>
                          setCommentDrafts((prev) => ({
                            ...prev,
                            [project.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleAddComment(project.id);
                          }
                        }}
                        placeholder="Adicionar comentário administrativo..."
                        className="flex-1 px-3 py-1.5 rounded-lg border border-border-subtle bg-surface-1 text-xs text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent"
                      />
                      <button
                        type="button"
                        disabled={isBusy || !(commentDrafts[project.id] ?? '').trim()}
                        onClick={() => handleAddComment(project.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-accent text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                      >
                        <span className="material-symbols-rounded text-[14px]">send</span>
                        Enviar
                      </button>
                    </div>

                    {project.comments.length === 0 ? (
                      <p className="text-[11px] text-fg-muted">Nenhum comentário registrado.</p>
                    ) : (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                        {project.comments.map((c) => {
                          const isOverride = c.content.startsWith('[admin_override]');
                          return (
                            <div
                              key={c.id}
                              className={`p-2 rounded-md text-xs border ${
                                isOverride
                                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                                  : 'border-border-subtle bg-surface-1 text-fg-secondary'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px] text-fg-muted mb-0.5">
                                <span className="font-semibold text-fg">{c.author_name}</span>
                                <span>{new Date(c.created_at).toLocaleString('pt-BR')}</span>
                              </div>
                              <p className="whitespace-pre-wrap break-words">{c.content}</p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Fast-Track */}
      {fastTrackProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleConfirmFastTrack}
            className="w-full max-w-md rounded-xl border border-border-subtle bg-surface-1 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-fg">Fast-track Administrativo</h3>
                <p className="text-xs text-fg-secondary mt-0.5">
                  Projeto: <span className="font-semibold text-fg">{fastTrackProject.title}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFastTrackProject(null)}
                className="text-fg-muted hover:text-fg cursor-pointer"
              >
                <span className="material-symbols-rounded text-[16px]">close</span>
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-fg">Fase de destino</label>
              <select
                value={fastTrackTargetPhase}
                onChange={(e) =>
                  setFastTrackTargetPhase(e.target.value as AdminStudioProjectPhase)
                }
                className="w-full px-3 py-2 rounded-lg border border-border-subtle bg-surface-2 text-xs text-fg focus:outline-none focus:border-accent"
              >
                {PHASE_ORDER.map((phase) => (
                  <option key={phase} value={phase}>
                    {PHASE_META[phase].label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-fg">
                Motivo do override (registrado em audit log)
              </label>
              <textarea
                rows={3}
                value={fastTrackReason}
                onChange={(e) => setFastTrackReason(e.target.value)}
                placeholder="Ex.: Aprovação emergencial pela coordenação..."
                className="w-full px-3 py-2 rounded-lg border border-border-subtle bg-surface-2 text-xs text-fg placeholder:text-fg-muted focus:outline-none focus:border-accent"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setFastTrackProject(null)}
                className="px-3 py-1.5 rounded-lg border border-border-subtle text-xs font-semibold text-fg-secondary hover:text-fg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={busyProjectId === fastTrackProject.id}
                className="px-3 py-1.5 rounded-lg bg-amber-500 text-black text-xs font-bold hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
              >
                Confirmar Fast-track
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal de Confirmação de Exclusão */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-xl border border-red-500/40 bg-surface-1 p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="material-symbols-rounded text-[20px] text-red-400 shrink-0 mt-0.5">warning</span>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-fg">Excluir projeto permanentemente?</h3>
                <p className="text-xs text-fg-secondary">
                  O projeto <span className="font-semibold text-fg">{deleteTarget.title}</span> e todos os seus documentos, branches, commits e comentários serão removidos em cascata. Esta ação não pode ser desfeita.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-1.5 rounded-lg border border-border-subtle text-xs font-semibold text-fg-secondary hover:text-fg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busyProjectId === deleteTarget.id}
                onClick={handleConfirmDelete}
                className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-500 disabled:opacity-50 cursor-pointer"
              >
                Excluir projeto
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

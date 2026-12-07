// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { Suspense, lazy, useState, useEffect, useCallback, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useStudio } from './StudioContext';
import {
  StudioModeToggle,
  STUDIO_PROJECT_TYPE_LABELS,
  useStudioMode,
} from './StudioModeContext';
import { StudioProjectStagePicker } from './StudioProjectStagePicker';
import { StudioProjectIdeaPanel } from './StudioProjectIdeaPanel';
import { StudioReviewApprovalView } from './StudioReviewApprovalView';
import { StudioEngineErrorBoundary } from './StudioEngineErrorBoundary';
import { StudioProjectMaterialsPreview } from './StudioProjectMaterialsPreview';
import { ASPECT_DIMENSIONS, type AspectRatioKey } from './types';

const StudioBranchManagerPanel = dynamic(
  () => import('./StudioBranchManagerPanel').then((m) => m.StudioBranchManagerPanel),
  { ssr: false }
);

const StudioScriptWorkbench = dynamic(
  () => import('./StudioScriptWorkbench').then((m) => m.StudioScriptWorkbench),
  {
    loading: () => (
      <div className="min-h-[260px] flex items-center justify-center text-xs text-fg-muted font-mono animate-pulse">
        Carregando editor de documentos...
      </div>
    ),
    ssr: false,
  }
);

const StudioProjectDriveDrawer = dynamic(
  () => import('./StudioProjectDriveDrawer').then((m) => m.StudioProjectDriveDrawer),
  { ssr: false }
);

const StudioProjectShareModal = dynamic(
  () => import('./StudioProjectShareModal').then((m) => m.StudioProjectShareModal),
  { ssr: false }
);

const StudioProjectSummaryBuilder = lazy(() =>
  import('./StudioProjectSummaryBuilder').then((m) => ({
    default: m.StudioProjectSummaryBuilder,
  }))
);

const StudioHubPostComposer = dynamic(
  () => import('./StudioHubPostComposer').then((m) => m.StudioHubPostComposer),
  {
    loading: () => (
      <div className="min-h-[260px] flex items-center justify-center text-xs text-fg-muted font-mono animate-pulse">
        Carregando compositor HUB /enviar...
      </div>
    ),
    ssr: false,
  }
);

const StudioVideoWorkbench = dynamic(
  () => import('./StudioVideoWorkbench').then((m) => m.StudioVideoWorkbench),
  {
    loading: () => (
      <div className="min-h-[320px] flex items-center justify-center text-xs text-fg-muted font-mono animate-pulse">
        Carregando Editor de Vídeo 60 FPS...
      </div>
    ),
    ssr: false,
  }
);
import {
  useStudioHostAdapter,
  type StudioProjectDetailPayload,
} from '../host-adapter';
import type {
  StudioProject,
  StudioProjectPhase,
  StudioProjectType,
  StudioSharePart,
} from '../types/studio-projects';
import type { SummaryCardStats } from '../lib/summary-card-exporter';

export function StudioProjectShellView() {
  const adapter = useStudioHostAdapter();
  const { activeProjectId, closeProject, openProject, loadProjectCanvas, setStage, orgSlug } = useStudio();
  const { isSimple } = useStudioMode();
  const [detail, setDetail] = useState<StudioProjectDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<StudioProjectPhase>('sugestao');
  const [elaboracaoDocId, setElaboracaoDocId] = useState<string>('');
  const [criacaoSurface, setCriacaoSurface] = useState<
    'overview' | 'imagem' | 'grafica' | 'video' | 'hub_composer'
  >('overview');
  const [driveDrawerOpen, setDriveDrawerOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [hubResetKey, setHubResetKey] = useState(0);
  const [recoveredVideoOverride, setRecoveredVideoOverride] = useState<{
    projectId: string;
    payload: unknown;
    updatedAt: number;
  } | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | undefined>(undefined);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingProject, setDeletingProject] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [summaryModalOpen, setSummaryModalOpen] = useState(false);
  const [activeShareUrl, setActiveShareUrl] = useState<string | null>(null);

  useEffect(() => {
    if (adapter.auth.currentUserId) {
      setCurrentUserId(adapter.auth.currentUserId);
      return;
    }
    adapter.auth
      .getCurrentUserId?.()
      .then((uid) => {
        if (uid) setCurrentUserId(uid);
      })
      .catch(() => {});
  }, [adapter]);

  const loadDetail = useCallback(async () => {
    if (!activeProjectId) return;
    setLoading(true);
    const res = await adapter.projects.getDetail(activeProjectId);
    setDetail(res);
    if (res.ok && res.project) {
      let nextTab: StudioProjectPhase =
        res.project.phase === 'arquivado' ? 'sugestao' : res.project.phase;
      if (typeof window !== 'undefined') {
        try {
          const savedTab = sessionStorage.getItem(`studio_return_tab_${res.project.id}`);
          if (savedTab === 'sugestao' || savedTab === 'elaboracao' || savedTab === 'criacao' || savedTab === 'revisao' || savedTab === 'aprovado') {
            nextTab = savedTab;
            sessionStorage.removeItem(`studio_return_tab_${res.project.id}`);
          }
        } catch {
          // ignore sessionStorage failure
        }
      }
      setActiveTab(nextTab);
      setCriacaoSurface(
        res.project.project_type === 'post_hub' ? 'hub_composer' : 'overview'
      );
    }
    setLoading(false);
  }, [activeProjectId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const handleProjectPatched = useCallback((updated: StudioProject) => {
    setDetail((prev) => (prev ? { ...prev, project: updated } : prev));
  }, []);

  const refreshActiveShareUrl = useCallback(async (projectId: string) => {
    if (!adapter.shares?.listShares) {
      setActiveShareUrl(null);
      return;
    }
    try {
      const res = await adapter.shares.listShares(projectId);
      if (!res.ok) return;
      const now = Date.now();
      const firstActive = (res.shares || []).find(
        (s) => !s.revoked_at && (!s.expires_at || new Date(s.expires_at).getTime() > now)
      );
      if (firstActive?.token) {
        const origin = typeof window !== 'undefined' ? window.location.origin : '';
        setActiveShareUrl(`${origin}/studio/share/${firstActive.token}`);
      } else {
        setActiveShareUrl(null);
      }
    } catch {
      // ignore share lookup failure
    }
  }, [adapter.shares]);

  const summaryStats = useMemo<SummaryCardStats>(() => {
    const docs = detail?.documents || [];
    const branches = detail?.branches || [];
    const comments = detail?.comments || [];
    const slides = detail?.project?.canvas_payload?.slides || [];

    let scriptWordsCount = 0;
    let avScenesCount = 0;
    let avTotalDurationSec = 0;

    for (const doc of docs) {
      const mainBr = branches.find(
        (b) => b.document_id === doc.id && b.is_main && b.status !== 'deleted'
      );
      const content = mainBr?.current_content || '';
      if (!content) continue;
      if (doc.doc_kind === 'script_av') {
        try {
          const parsed = JSON.parse(content) as {
            scenes?: Array<{ durationSec?: number }>;
          };
          if (Array.isArray(parsed?.scenes)) {
            avScenesCount += parsed.scenes.length;
            for (const sc of parsed.scenes) {
              if (typeof sc?.durationSec === 'number' && Number.isFinite(sc.durationSec)) {
                avTotalDurationSec += sc.durationSec;
              }
            }
          }
        } catch {
          // ignore invalid JSON
        }
      } else {
        const words = content.trim().split(/\s+/).filter(Boolean);
        scriptWordsCount += words.length;
      }
    }

    return {
      documentsCount: docs.length,
      scriptWordsCount,
      avScenesCount,
      avTotalDurationSec,
      canvasSlidesCount: Array.isArray(slides) ? slides.length : 0,
      openCommentsCount: comments.filter((c) => !c.resolved_at).length,
      openBranchesCount: branches.filter((b) => !b.is_main && b.status === 'open').length,
    };
  }, [detail]);

  if (!activeProjectId) return null;

  if (loading) {
    return (
      <div className="min-h-[400px] flex items-center justify-center text-xs text-fg-muted font-mono animate-pulse">
        Carregando projeto colaborativo...
      </div>
    );
  }

  if (!detail?.ok || !detail.project) {
    return (
      <div className="max-w-3xl mx-auto p-6 text-center space-y-3 text-xs backdrop-card">
        <p className="text-rose-600 dark:text-rose-400 font-semibold">
          {detail?.error || 'Projeto não encontrado.'}
        </p>
        <button
          type="button"
          onClick={closeProject}
          className="px-4 py-2 rounded-xl border border-border-subtle text-fg cursor-pointer"
        >
          Voltar ao Studio
        </button>
      </div>
    );
  }

  const project = detail.project;
  const caps = detail.myCapabilities;

  const handleTransition = async (targetPhase: StudioProjectPhase, notes?: string) => {
    const res = await adapter.projects.transitionPhase({
      projectId: project.id,
      targetPhase,
      notes,
    });
    if (!res.ok) {
      setNotice(res.error || 'Não foi possível alterar a etapa.');
      return;
    }
    setNotice(null);
    await loadDetail();
  };

  const openCanvasWithFormat = (
    chosenAspect?: AspectRatioKey,
    targetType?: StudioProjectType
  ) => {
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem(`studio_return_tab_${project.id}`, activeTab);
      } catch {
        // ignore
      }
    }
    const existingSlides = project.canvas_payload?.slides || [];
    const effectiveAspect = chosenAspect || project.canvas_aspect_ratio || '1:1';
    const slidesForAspect = chosenAspect
      ? existingSlides.map((s) => ({ ...s, aspectRatio: effectiveAspect }))
      : existingSlides;
    loadProjectCanvas(
      slidesForAspect,
      effectiveAspect,
      targetType || project.project_type
    );
  };

  const handleOpenCanvasEditor = () => {
    openCanvasWithFormat();
  };

  const handleDeriveProject = async (input: {
    title: string;
    projectType: StudioProjectType;
  }): Promise<{ ok: boolean; error?: string }> => {
    const res = await adapter.projects.create({
      organizationId: project.organization_id || '',
      title: input.title,
      projectType: input.projectType,
      initialPhase: 'sugestao',
      subteamId: project.subteam_id || null,
      objectivesMarkdown: project.objectives_markdown || '',
      methodologyMarkdown: project.methodology_markdown || '',
      parentProjectId: project.id,
      derivedFromMethodologyVersion: project.methodology_version ?? 1,
    });
    if (!res.ok || !res.project) {
      return { ok: false, error: res.error || 'Falha ao criar formato derivado.' };
    }
    openProject(res.project.id);
    return { ok: true };
  };

  const handleDeleteCurrentProject = async () => {
    if (!adapter.projects.delete || deletingProject) return;
    setDeletingProject(true);
    const res = await adapter.projects.delete(project.id);
    setDeletingProject(false);
    if (!res.ok) {
      setConfirmDeleteOpen(false);
      setNotice(res.error || 'Não foi possível excluir o projeto.');
      return;
    }
    setConfirmDeleteOpen(false);
    closeProject();
  };

  const canDeleteProject = Boolean(
    !isSimple &&
      adapter.projects.delete &&
      (caps?.isOrgOwner || caps?.isOrgAdmin || caps?.canArchiveProject)
  );

  const imageAspectOptions: AspectRatioKey[] = ['1:1', '4:5', '9:16', '16:9'];
  const graphicAspectOptions: AspectRatioKey[] = ['a4', 'a3', 'panfleto', 'custom'];

  const projectHeaderSlot = (
    <div className="space-y-2 pb-2 border-b border-border-subtle">
      {/* Linha superior: Voltar + Ações rápidas Mobile */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={closeProject}
          className="px-2.5 py-1.5 rounded-xl border border-border-subtle backdrop-card-inner text-xs font-bold text-fg-secondary hover:text-fg hover:bg-surface-hover cursor-pointer flex items-center gap-1 shrink-0"
        >
          <span className="material-symbols-outlined text-[15px]">arrow_back</span>
          <span>Projetos</span>
        </button>

        {/* Mobile (< md): Toggle de Modo + ações rápidas */}
        <div className="flex md:hidden items-center gap-1.5 flex-wrap justify-end">
          <StudioModeToggle />
          {adapter.shares && (
            <button
              type="button"
              onClick={() => setShareModalOpen(true)}
              className="px-2 py-1.5 rounded-xl border border-border-subtle backdrop-card-inner text-[11px] font-semibold text-fg-secondary hover:text-fg cursor-pointer flex items-center gap-1"
              title="Compartilhar projeto"
            >
              <span className="material-symbols-outlined text-[14px]">share</span>
              <span>Compartilhar</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void refreshActiveShareUrl(project.id);
              setSummaryModalOpen(true);
            }}
            className="px-2 py-1.5 rounded-xl border border-border-subtle backdrop-card-inner text-[11px] font-semibold text-fg-secondary hover:text-fg cursor-pointer flex items-center gap-1"
            title="Exportar Card Resumo (PNG/PDF)"
          >
            <span className="material-symbols-outlined text-[14px]">summarize</span>
            <span>Resumo</span>
          </button>
          {!isSimple && caps?.canArchiveProject && (
            <button
              type="button"
              onClick={() =>
                handleTransition(
                  project.phase === 'arquivado'
                    ? project.archived_from_phase || 'sugestao'
                    : 'arquivado'
                )
              }
              className="px-2 py-1.5 rounded-xl border border-border-subtle backdrop-card-inner text-[11px] font-semibold text-fg-secondary hover:text-fg cursor-pointer"
            >
              {project.phase === 'arquivado' ? 'Desarquivar' : 'Arquivar'}
            </button>
          )}
          {canDeleteProject && (
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              className="p-1.5 rounded-xl border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer flex items-center"
              aria-label="Excluir projeto"
              title="Excluir este projeto permanentemente"
            >
              <span className="material-symbols-outlined text-[16px]">delete_outline</span>
            </button>
          )}
        </div>
      </div>

      {/* Título + Tipo */}
      <div className="space-y-1.5 min-w-0">
        <h2 className="text-sm sm:text-base font-black text-fg truncate md:whitespace-normal md:line-clamp-2 leading-tight w-full">
          {project.title}
        </h2>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="px-2 py-0.5 rounded-md backdrop-card-inner border border-border-subtle font-bold text-fg-secondary">
            {STUDIO_PROJECT_TYPE_LABELS[project.project_type] || project.project_type}
          </span>
          {!isSimple && (
            <span className="font-mono text-fg-muted">
              {project.project_type === 'video'
                ? `Timeline v${project.video_timeline_version ?? 1}`
                : `Canvas v${project.canvas_version}`}
            </span>
          )}
          {project.phase === 'arquivado' && (
            <span className="px-2 py-0.5 rounded-md border border-amber-500/40 bg-amber-500/10 font-bold text-amber-600 dark:text-amber-300">
              Arquivado
            </span>
          )}
        </div>
      </div>

      {/* Desktop (md+): Toggle Simples/Complexo + Compartilhar + Resumo */}
      <div className="hidden md:flex items-center gap-1.5 flex-wrap pt-0.5">
        <StudioModeToggle />
        {adapter.shares && (
          <button
            type="button"
            onClick={() => setShareModalOpen(true)}
            className="px-2.5 py-1.5 rounded-xl border border-border-subtle backdrop-card-inner text-[11px] font-semibold text-fg-secondary hover:text-fg hover:border-accent-primary/50 cursor-pointer flex items-center gap-1"
            title="Compartilhar projeto com link granular"
          >
            <span className="material-symbols-outlined text-[14px]">share</span>
            <span>Compartilhar</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            void refreshActiveShareUrl(project.id);
            setSummaryModalOpen(true);
          }}
          className="px-2.5 py-1.5 rounded-xl border border-border-subtle backdrop-card-inner text-[11px] font-semibold text-fg-secondary hover:text-fg hover:border-accent-primary/50 cursor-pointer flex items-center gap-1"
          title="Exportar Card Resumo (PNG/PDF)"
        >
          <span className="material-symbols-outlined text-[14px]">summarize</span>
          <span>Resumo</span>
        </button>
      </div>
    </div>
  );

  const hasFooterActions = (!isSimple && Boolean(caps?.canArchiveProject)) || canDeleteProject;
  const projectFooterSlot = hasFooterActions ? (
    <div className="hidden md:block pt-2 border-t border-border-subtle">
      <div className="flex items-center gap-1.5 flex-wrap">
        {!isSimple && caps?.canArchiveProject && (
          <button
            type="button"
            onClick={() =>
              handleTransition(
                project.phase === 'arquivado'
                  ? project.archived_from_phase || 'sugestao'
                  : 'arquivado'
              )
            }
            className="flex-1 justify-center px-2.5 py-1.5 rounded-xl border border-border-subtle backdrop-card-inner text-[11px] font-semibold text-fg-secondary hover:text-fg cursor-pointer"
          >
            {project.phase === 'arquivado' ? 'Desarquivar' : 'Arquivar'}
          </button>
        )}
        {canDeleteProject && (
          <button
            type="button"
            onClick={() => setConfirmDeleteOpen(true)}
            className="px-2.5 py-1.5 rounded-xl border border-rose-500/30 text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer flex items-center gap-1"
            title="Excluir este projeto permanentemente"
          >
            <span className="material-symbols-outlined text-[15px]">delete_outline</span>
            <span>Excluir</span>
          </button>
        )}
      </div>
    </div>
  ) : undefined;

  return (
    <div className="max-w-6xl mx-auto w-full py-2 sm:py-3 px-2 sm:px-4">
      <div className="flex flex-col md:flex-row items-start gap-3 md:gap-4">
        {/* Navegação do Projeto: Strip compacto no Mobile / Sidebar lateral (320px) no Desktop */}
        <aside className="w-full md:w-80 shrink-0 md:sticky md:top-4 min-w-0">
          <StudioProjectStagePicker
            project={project}
            activeTab={activeTab}
            capabilities={caps}
            approvals={detail.approvals || []}
            parentProject={detail.parentProject || null}
            derivedProjects={detail.derivedProjects || []}
            headerSlot={projectHeaderSlot}
            footerSlot={projectFooterSlot}
            onSelectStage={setActiveTab}
            onTransitionPhase={handleTransition}
            onOpenCanvasEditor={handleOpenCanvasEditor}
            onOpenProject={openProject}
            onDeriveProject={handleDeriveProject}
          />
        </aside>

        {/* Área Editável Imediata da Etapa */}
        <div className="flex-1 min-w-0 w-full space-y-3">
          {notice && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-elevated border border-amber-500/40 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center justify-between gap-2"
            >
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-fg-muted hover:text-fg cursor-pointer"
                aria-label="Fechar aviso"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>
          )}

          <section className="min-w-0">
            {activeTab === 'sugestao' && (
              <StudioProjectIdeaPanel
                project={project}
                subteams={detail.subteams || []}
                members={detail.members || []}
                comments={detail.comments || []}
                methodologyDimensions={detail.methodologyDimensions || []}
                materialRequests={detail.materialRequests || []}
                currentUserId={currentUserId}
                orgSlug={detail.organizationSlug || orgSlug || undefined}
                orgDisplayName={detail.organizationName || undefined}
                onUpdated={handleProjectPatched}
                onRefresh={loadDetail}
              />
            )}

            {activeTab === 'elaboracao' && caps && (
              <>
                <StudioScriptWorkbench
                  project={project}
                  documents={detail.documents || []}
                  branches={detail.branches || []}
                  commits={detail.commits || []}
                  comments={detail.comments || []}
                  capabilities={caps}
                  currentUserId={currentUserId}
                  activeDocId={elaboracaoDocId}
                  onSelectDoc={setElaboracaoDocId}
                  onRefresh={loadDetail}
                />
                {!isSimple && (detail.documents || []).length > 0 && (
                  <StudioBranchManagerPanel
                    projectId={project.id}
                    documents={detail.documents || []}
                    branches={detail.branches || []}
                    commits={detail.commits || []}
                    members={detail.members || []}
                    canManageBranches={Boolean(caps.isOrgAdmin || caps.isOrgOwner)}
                    activeDocId={elaboracaoDocId}
                    onSelectDoc={setElaboracaoDocId}
                    onRefresh={loadDetail}
                  />
                )}
              </>
            )}

            {activeTab === 'criacao' && (
              <div className="backdrop-card p-3 sm:p-4 space-y-4 text-xs">
                {/* 1. Pré-visualização de todos os materiais já criados neste projeto */}
                <StudioProjectMaterialsPreview
                  project={project}
                  isSimple={isSimple}
                  onEditCanvasSlide={handleOpenCanvasEditor}
                  onOpenVideoEditor={() => setCriacaoSurface('video')}
                  onOpenHubComposer={() => setCriacaoSurface('hub_composer')}
                />

                {/* 2. Opções de criação dentro do projeto: Imagem / Gráfica / Vídeo (+ HUB em Complexo) */}
                <div className="border-t border-border-subtle pt-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-bold text-fg text-xs sm:text-sm">
                        O que deseja criar ou editar?
                      </h4>
                      <p className="text-[11px] text-fg-muted">
                        Ao finalizar no Designer, o material volta automaticamente para visualização aqui no projeto (sem ir direto para publicação).
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setCriacaoSurface((curr) => (curr === 'imagem' ? 'overview' : 'imagem'))
                      }
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer flex items-center gap-2.5 ${
                        criacaoSurface === 'imagem'
                          ? 'backdrop-card-inner border-accent-primary ring-1 ring-accent-primary/30'
                          : 'border-border-subtle bg-app hover:border-accent-primary/60'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[20px] text-[var(--accent-primary-text)] shrink-0">
                        image
                      </span>
                      <div className="min-w-0">
                        <span className="font-bold text-fg block">Imagem / Arte</span>
                        <span className="text-[10px] text-fg-muted block truncate">
                          Feed, retrato, stories, carrossel
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setCriacaoSurface((curr) => (curr === 'grafica' ? 'overview' : 'grafica'))
                      }
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer flex items-center gap-2.5 ${
                        criacaoSurface === 'grafica'
                          ? 'backdrop-card-inner border-accent-primary ring-1 ring-accent-primary/30'
                          : 'border-border-subtle bg-app hover:border-accent-primary/60'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[20px] text-[var(--accent-secondary-text)] shrink-0">
                        description
                      </span>
                      <div className="min-w-0">
                        <span className="font-bold text-fg block">Gráfica / Impressão</span>
                        <span className="text-[10px] text-fg-muted block truncate">
                          Pôster A4/A3, panfleto, personalizado
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setCriacaoSurface((curr) => (curr === 'video' ? 'overview' : 'video'))
                      }
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer flex items-center gap-2.5 ${
                        criacaoSurface === 'video'
                          ? 'backdrop-card-inner border-accent-primary ring-1 ring-accent-primary/30'
                          : 'border-border-subtle bg-app hover:border-accent-primary/60'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[20px] text-[var(--accent-primary-text)] shrink-0">
                        movie
                      </span>
                      <div className="min-w-0">
                        <span className="font-bold text-fg block">Vídeo</span>
                        <span className="text-[10px] text-fg-muted block truncate">
                          Timeline, legendas e áudio
                        </span>
                      </div>
                    </button>
                  </div>

                  {!isSimple && (
                    <div className="flex items-center justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          setCriacaoSurface((curr) =>
                            curr === 'hub_composer' ? 'overview' : 'hub_composer'
                          )
                        }
                        className={`px-3 py-1.5 rounded-xl border font-bold flex items-center gap-1.5 cursor-pointer ${
                          criacaoSurface === 'hub_composer'
                            ? 'border-accent-primary bg-accent-primary text-on-accent-primary'
                            : 'border-border-subtle text-fg-secondary hover:text-fg'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[15px]">hub</span>
                        <span>Compositor HUB /enviar</span>
                      </button>
                    </div>
                  )}

                  {/* Formatos rápidos de Imagem */}
                  {criacaoSurface === 'imagem' && (
                    <div className="p-3 rounded-xl bg-app border border-border-subtle space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-fg">Escolha o formato da imagem:</span>
                        {(project.canvas_payload?.slides || []).length > 0 && (
                          <button
                            type="button"
                            onClick={handleOpenCanvasEditor}
                            className="text-[11px] font-bold text-[var(--accent-primary-text)] hover:underline cursor-pointer"
                          >
                            Continuar arte atual ({project.canvas_aspect_ratio}) →
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {imageAspectOptions.map((asp) => (
                          <button
                            key={asp}
                            type="button"
                            onClick={() => openCanvasWithFormat(asp, 'post')}
                            className="p-2.5 rounded-xl border border-border-subtle backdrop-card-inner hover:border-accent-primary text-left cursor-pointer transition-colors"
                          >
                            <span className="font-bold text-fg block">
                              {ASPECT_DIMENSIONS[asp].label}
                            </span>
                            <span className="text-[10px] font-mono text-fg-muted">
                              {ASPECT_DIMENSIONS[asp].width}×{ASPECT_DIMENSIONS[asp].height}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Formatos rápidos de Gráfica */}
                  {criacaoSurface === 'grafica' && (
                    <div className="p-3 rounded-xl bg-app border border-border-subtle space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-fg">Escolha o formato gráfico:</span>
                        {(project.canvas_payload?.slides || []).length > 0 && (
                          <button
                            type="button"
                            onClick={handleOpenCanvasEditor}
                            className="text-[11px] font-bold text-[var(--accent-primary-text)] hover:underline cursor-pointer"
                          >
                            Continuar material atual ({project.canvas_aspect_ratio}) →
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {graphicAspectOptions.map((asp) => (
                          <button
                            key={asp}
                            type="button"
                            onClick={() => openCanvasWithFormat(asp, 'poster')}
                            className="p-2.5 rounded-xl border border-border-subtle backdrop-card-inner hover:border-accent-primary text-left cursor-pointer transition-colors"
                          >
                            <span className="font-bold text-fg block">
                              {ASPECT_DIMENSIONS[asp].label}
                            </span>
                            <span className="text-[10px] font-mono text-fg-muted">
                              {asp === 'custom'
                                ? 'Sob medida (mm/cm/px)'
                                : `${ASPECT_DIMENSIONS[asp].width}×${ASPECT_DIMENSIONS[asp].height}`}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {criacaoSurface === 'hub_composer' && (
                  <StudioEngineErrorBoundary
                    key={hubResetKey}
                    engineKind="hub"
                    projectId={project.id}
                    userId={currentUserId}
                    isSimple={isSimple}
                    onRecoverSnapshot={(snap) => {
                      if (snap?.payload && typeof snap.payload === 'object') {
                        handleProjectPatched({
                          ...project,
                          hub_post_metadata: snap.payload as StudioProject['hub_post_metadata'],
                        });
                        setNotice('Rascunho do compositor HUB recuperado do backup local.');
                      }
                      setHubResetKey((k) => k + 1);
                    }}
                    onResetEngine={() => {
                      setHubResetKey((k) => k + 1);
                      void loadDetail();
                    }}
                  >
                    <StudioHubPostComposer
                      project={project}
                      orgSlug={detail.organizationSlug || orgSlug || 'labdiv'}
                      capabilities={caps}
                      onProjectUpdated={handleProjectPatched}
                      onOpenVisualCanvas={handleOpenCanvasEditor}
                    />
                  </StudioEngineErrorBoundary>
                )}

                {criacaoSurface === 'video' && (
                  <StudioEngineErrorBoundary
                    engineKind="video"
                    projectId={project.id}
                    userId={currentUserId}
                    isSimple={isSimple}
                    onRecoverSnapshot={(snap) => {
                      if (snap?.payload) {
                        setRecoveredVideoOverride({
                          projectId: project.id,
                          payload: snap.payload,
                          updatedAt: snap.updatedAt,
                        });
                        setNotice('Rascunho local do editor de vídeo recuperado com sucesso.');
                      }
                    }}
                    onResetEngine={() => {
                      setRecoveredVideoOverride(null);
                      void loadDetail();
                    }}
                  >
                    <StudioVideoWorkbench
                      project={project}
                      currentUserId={currentUserId}
                      recoveredTimelineOverride={
                        recoveredVideoOverride?.projectId === project.id
                          ? recoveredVideoOverride
                          : null
                      }
                      roteiroMarkdown={(() => {
                        const scriptDoc =
                          (detail.documents || []).find((d) => d.doc_kind === 'roteiro') ||
                          (detail.documents || [])[0];
                        if (!scriptDoc) return '';
                        const mainBr = (detail.branches || []).find(
                          (b) => b.document_id === scriptDoc.id && b.is_main && b.status !== 'deleted'
                        );
                        return mainBr?.current_content || '';
                      })()}
                      onProjectPatched={handleProjectPatched}
                      onRefresh={loadDetail}
                      onFinishInProject={() => {
                        setCriacaoSurface('overview');
                        setNotice('Vídeo salvo no projeto para visualização em Criar material.');
                      }}
                    />
                  </StudioEngineErrorBoundary>
                )}
              </div>
            )}

            {(activeTab === 'revisao' || activeTab === 'aprovado') && caps && (
              <StudioReviewApprovalView
                project={project}
                documents={detail.documents || []}
                branches={detail.branches || []}
                commits={detail.commits || []}
                comments={detail.comments || []}
                capabilities={caps}
                orgSlug={detail.organizationSlug || orgSlug || undefined}
                publishAudits={detail.publishAudits || []}
                onTransitionPhase={handleTransition}
                onOpenPublish={() => {
                  loadProjectCanvas(
                    project.canvas_payload?.slides || [],
                    project.canvas_aspect_ratio || '1:1',
                    project.project_type
                  );
                  setStage('publish');
                }}
                onRefresh={loadDetail}
              />
            )}
          </section>
        </div>
      </div>

      <StudioProjectDriveDrawer
        isOpen={driveDrawerOpen}
        onClose={() => setDriveDrawerOpen(false)}
        scope={project.organization_id ? 'org' : 'personal'}
        organizationId={project.organization_id || ''}
        orgSlug={detail.organizationSlug || orgSlug || ''}
        userId={currentUserId}
        projectId={project.id}
        projectTitle={project.title}
        projectPhase={project.phase}
      />

      <StudioProjectShareModal
        isOpen={shareModalOpen}
        projectId={project.id}
        projectTitle={project.title}
        initialAllowedParts={
          (activeTab === 'sugestao'
            ? ['summary']
            : activeTab === 'elaboracao'
              ? ['summary', 'script', 'script_av']
              : activeTab === 'criacao'
                ? ['canvas', 'video']
                : ['summary', 'script', 'script_av', 'canvas', 'video']) as StudioSharePart[]
        }
        summaryBuilderProps={{
          project,
          organizationName: detail.organizationName ?? null,
          stats: summaryStats,
          shareUrl: activeShareUrl,
        }}
        onClose={() => {
          setShareModalOpen(false);
          void refreshActiveShareUrl(project.id);
        }}
      />

      {summaryModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs animate-in fade-in"
          role="dialog"
          aria-modal="true"
          aria-label="Card Resumo do Projeto"
          onClick={() => setSummaryModalOpen(false)}
        >
          <div
            className="w-full max-w-3xl max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <Suspense
              fallback={
                <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center text-xs text-fg-muted font-mono animate-pulse">
                  Carregando construtor de resumo...
                </div>
              }
            >
              <StudioProjectSummaryBuilder
                isOpen={summaryModalOpen}
                project={project}
                organizationName={detail.organizationName ?? null}
                stats={summaryStats}
                shareUrl={activeShareUrl}
                onClose={() => setSummaryModalOpen(false)}
              />
            </Suspense>
          </div>
        </div>
      )}

      {confirmDeleteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs animate-in fade-in"
          role="dialog"
          aria-modal="true"
          aria-label="Excluir projeto"
          onClick={() => !deletingProject && setConfirmDeleteOpen(false)}
        >
          <div
            className="bg-surface border border-border-subtle rounded-2xl p-5 max-w-sm w-full space-y-4 shadow-2xl text-fg"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
              <span className="material-symbols-outlined text-[22px]">delete_forever</span>
              <h3 className="font-bold text-sm">Excluir projeto?</h3>
            </div>
            <p className="text-xs text-fg-secondary leading-relaxed">
              O projeto <strong className="text-fg">&ldquo;{project.title}&rdquo;</strong> e seus roteiros/revisões vinculados serão removidos permanentemente do Studio.
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-border-subtle">
              <button
                type="button"
                disabled={deletingProject}
                onClick={() => setConfirmDeleteOpen(false)}
                className="px-3 py-1.5 rounded-xl border border-border-subtle text-xs font-bold text-fg-secondary hover:text-fg cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingProject}
                onClick={() => void handleDeleteCurrentProject()}
                className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {deletingProject ? 'Excluindo...' : 'Confirmar exclusão'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

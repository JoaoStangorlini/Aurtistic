// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState } from 'react';
import {
  STUDIO_PHASE_HUMAN_COPY,
  STUDIO_PROJECT_TYPE_LABELS,
  useStudioMode,
} from './StudioModeContext';
import type {
  StudioProjectDerivedSummary,
  StudioProjectParentSummary,
} from '../host-adapter';
import type {
  StudioApprovalCapabilities,
  StudioProject,
  StudioProjectApproval,
  StudioProjectPhase,
  StudioProjectType,
} from '../types/studio-projects';

interface StageItem {
  id: 'sugestao' | 'elaboracao' | 'criacao' | 'revisao';
  order: number;
  matchesPhases: StudioProjectPhase[];
  simpleTitle: string;
  complexTitle: string;
}

const STAGE_ITEMS: StageItem[] = [
  {
    id: 'sugestao',
    order: 1,
    matchesPhases: ['sugestao'],
    simpleTitle: STUDIO_PHASE_HUMAN_COPY.sugestao.simpleTitle,
    complexTitle: STUDIO_PHASE_HUMAN_COPY.sugestao.complexTitle,
  },
  {
    id: 'elaboracao',
    order: 2,
    matchesPhases: ['elaboracao'],
    simpleTitle: STUDIO_PHASE_HUMAN_COPY.elaboracao.simpleTitle,
    complexTitle: STUDIO_PHASE_HUMAN_COPY.elaboracao.complexTitle,
  },
  {
    id: 'criacao',
    order: 3,
    matchesPhases: ['criacao'],
    simpleTitle: STUDIO_PHASE_HUMAN_COPY.criacao.simpleTitle,
    complexTitle: STUDIO_PHASE_HUMAN_COPY.criacao.complexTitle,
  },
  {
    id: 'revisao',
    order: 4,
    matchesPhases: ['revisao', 'aprovado'],
    simpleTitle: STUDIO_PHASE_HUMAN_COPY.revisao.simpleTitle,
    complexTitle: '4. Revisão & Aprovação',
  },
];

const PHASE_ORDER: Array<Exclude<StudioProjectPhase, 'arquivado'>> = [
  'sugestao',
  'elaboracao',
  'criacao',
  'revisao',
  'aprovado',
];

const PROJECT_TYPE_OPTIONS = Object.entries(STUDIO_PROJECT_TYPE_LABELS) as Array<
  [StudioProjectType, string]
>;

export interface StudioProjectStagePickerProps {
  project: StudioProject;
  activeTab: StudioProjectPhase;
  capabilities?: StudioApprovalCapabilities;
  approvals?: StudioProjectApproval[];
  parentProject?: StudioProjectParentSummary | null;
  derivedProjects?: StudioProjectDerivedSummary[];
  headerSlot?: React.ReactNode;
  footerSlot?: React.ReactNode;
  onSelectStage: (phase: StudioProjectPhase) => void;
  onTransitionPhase: (targetPhase: StudioProjectPhase, notes?: string) => Promise<void>;
  onOpenCanvasEditor: () => void;
  onOpenProject: (projectId: string) => void;
  onDeriveProject: (input: {
    title: string;
    projectType: StudioProjectType;
  }) => Promise<{ ok: boolean; error?: string }>;
}

export function StudioProjectStagePicker({
  project,
  activeTab,
  capabilities,
  approvals = [],
  parentProject = null,
  derivedProjects = [],
  headerSlot,
  footerSlot,
  onSelectStage,
  onTransitionPhase,
  onOpenCanvasEditor: _onOpenCanvasEditor,
  onOpenProject,
  onDeriveProject,
}: StudioProjectStagePickerProps) {
  const { isSimple } = useStudioMode();
  const [expandedPanel, setExpandedPanel] = useState<'none' | 'derived' | 'history'>('none');
  const [deriveFormOpen, setDeriveFormOpen] = useState(false);
  const [deriveTitle, setDeriveTitle] = useState(`${project.title} — Adaptação`);
  const [deriveType, setDeriveType] = useState<StudioProjectType>('insta_carrossel');
  const [deriving, setDeriving] = useState(false);
  const [deriveError, setDeriveError] = useState<string | null>(null);
  const [dismissedParentBanner, setDismissedParentBanner] = useState(false);
  const [transitioning, setTransitioning] = useState(false);

  const isLockedApproved = project.phase === 'aprovado' || Boolean(project.final_approved_at);
  const currentPhaseIdx = PHASE_ORDER.indexOf(
    project.phase === 'arquivado' ? project.archived_from_phase || 'sugestao' : project.phase
  );

  // V3-Q8: banner não destrutivo quando metodologia do projeto principal avançou
  const hasParentMethodologyUpdate = Boolean(
    parentProject &&
      !dismissedParentBanner &&
      (parentProject.methodology_version ?? 1) > (project.derived_from_methodology_version ?? 1)
  );

  const handleAdvance = async (targetPhase: StudioProjectPhase) => {
    if (isLockedApproved || transitioning) return;
    setTransitioning(true);
    try {
      await onTransitionPhase(targetPhase);
    } finally {
      setTransitioning(false);
    }
  };

  const handleCreateDerived = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deriveTitle.trim()) {
      setDeriveError('Informe um título para o material derivado.');
      return;
    }
    setDeriving(true);
    setDeriveError(null);
    const res = await onDeriveProject({
      title: deriveTitle.trim(),
      projectType: deriveType,
    });
    setDeriving(false);
    if (!res.ok) {
      setDeriveError(res.error || 'Não foi possível criar o material derivado.');
      return;
    }
    setDeriveFormOpen(false);
  };

  const toggleExtraPanel = (panel: 'derived' | 'history') => {
    setExpandedPanel((curr) => (curr === panel ? 'none' : panel));
  };

  const renderPrimaryAdvanceButton = (fullWidth = false) => {
    if (isLockedApproved) return null;

    if (project.phase === 'sugestao') {
      return (
        <button
          type="button"
          disabled={transitioning}
          onClick={() => handleAdvance('elaboracao')}
          className={`${fullWidth ? 'w-full justify-center' : ''} px-3.5 py-2 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer disabled:opacity-50 flex items-center gap-1.5 text-xs`}
        >
          <span>
            {transitioning
              ? 'Avançando...'
              : isSimple
                ? 'Avançar para Texto →'
                : 'Avançar para Elaboração →'}
          </span>
        </button>
      );
    }

    if (project.phase === 'elaboracao') {
      return (
        <button
          type="button"
          disabled={!capabilities?.canApproveScript || transitioning}
          onClick={() =>
            handleAdvance(project.skip_phases.includes('criacao') ? 'revisao' : 'criacao')
          }
          className={`${fullWidth ? 'w-full justify-center' : ''} px-3.5 py-2 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer disabled:opacity-40 flex items-center gap-1.5 text-xs`}
        >
          <span>
            {capabilities?.canApproveScript
              ? isSimple
                ? 'Ir para Criação →'
                : 'Aprovar Roteiro & Avançar →'
              : 'Aguardando aprovação do texto'}
          </span>
        </button>
      );
    }

    if (project.phase === 'criacao') {
      return (
        <button
          type="button"
          disabled={transitioning}
          onClick={() => handleAdvance('revisao')}
          className={`${fullWidth ? 'w-full justify-center' : ''} px-3.5 py-2 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer disabled:opacity-50 flex items-center gap-1.5 text-xs`}
        >
          <span>
            {transitioning
              ? 'Enviando...'
              : isSimple
                ? 'Enviar para Revisão →'
                : 'Enviar para Revisão →'}
          </span>
        </button>
      );
    }

    if (project.phase === 'revisao') {
      return (
        <button
          type="button"
          disabled={!capabilities?.canApproveFinal || transitioning}
          onClick={() => handleAdvance('aprovado')}
          className={`${fullWidth ? 'w-full justify-center' : ''} px-3.5 py-2 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer disabled:opacity-40 flex items-center gap-1.5 text-xs`}
        >
          <span>
            {capabilities?.canApproveFinal
              ? isSimple
                ? 'Finalizar e aprovar'
                : 'Homologar Projeto Final'
              : 'Aguardando aprovação final'}
          </span>
        </button>
      );
    }

    return null;
  };

  const renderToolsButtons = (expandFullWidth: boolean) => (
    <div className="flex items-center gap-1.5 flex-wrap">
      <button
        type="button"
        onClick={() => toggleExtraPanel('derived')}
        aria-expanded={expandedPanel === 'derived'}
        className={`${expandFullWidth ? 'flex-1 justify-center ' : ''}px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold cursor-pointer flex items-center gap-1 transition-colors ${
          expandedPanel === 'derived'
            ? 'border-accent-primary text-[var(--accent-primary-text)] bg-[var(--accent-primary)]/10'
            : 'border-border-subtle hover:bg-surface-hover text-fg-secondary hover:text-fg'
        }`}
      >
        <span className="material-symbols-outlined text-[14px]">account_tree</span>
        <span>Ramos ({derivedProjects.length})</span>
      </button>

      {!isSimple && (
        <button
          type="button"
          onClick={() => toggleExtraPanel('history')}
          aria-expanded={expandedPanel === 'history'}
          className={`${expandFullWidth ? 'flex-1 justify-center ' : ''}px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold cursor-pointer flex items-center gap-1 transition-colors ${
            expandedPanel === 'history'
              ? 'border-accent-primary text-[var(--accent-primary-text)] bg-[var(--accent-primary)]/10'
              : 'border-border-subtle hover:bg-surface-hover text-fg-secondary hover:text-fg'
          }`}
        >
          <span className="material-symbols-outlined text-[14px]">history</span>
          <span>Aprovações ({approvals.length})</span>
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-2.5">
      {/* Container Unificado Único (.backdrop-card) — Mobile: Strip 1 linha | Desktop: Sidebar Sticky Vertical */}
      <div className="backdrop-card p-2.5 sm:p-3 md:p-3.5 space-y-2.5 md:space-y-3">
        {headerSlot}

        {/* Banner compacto de Trava em Aprovado (dentro do painel de controle, sem card aninhado) */}
        {isLockedApproved && (
          <div
            role="status"
            className="p-2.5 rounded-xl bg-elevated border border-emerald-500/40 space-y-2 text-xs"
          >
            <div className="flex items-start gap-2">
              <span className="material-symbols-outlined text-[16px] text-emerald-600 dark:text-emerald-400 shrink-0">
                verified_user
              </span>
              <div className="min-w-0">
                <p className="font-bold text-fg leading-snug">
                  {isSimple ? 'Material finalizado e protegido' : 'Homologado (trava P7-A)'}
                </p>
                {!isSimple && (
                  <p className="text-[11px] text-fg-muted leading-snug">
                    Edições diretas e sobrescrita estão bloqueadas após aprovação final.
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setExpandedPanel('derived');
                setDeriveFormOpen(true);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg border border-border-subtle bg-app hover:bg-surface-hover text-fg font-bold cursor-pointer text-[11px]"
            >
              + Criar novo ramo
            </button>
          </div>
        )}

        {/* V3-Q8: Banner discreto quando metodologia pai foi atualizada */}
        {hasParentMethodologyUpdate && parentProject && (
          <div
            role="status"
            className="p-2.5 rounded-xl bg-elevated border border-amber-500/40 space-y-2 text-xs"
          >
            <div className="flex items-start gap-2 min-w-0">
              <span className="material-symbols-outlined text-[16px] text-[var(--accent-secondary-text)] shrink-0">
                sync_problem
              </span>
              <div className="min-w-0">
                <p className="font-bold text-fg leading-snug">
                  {isSimple
                    ? `Ideia pai "${parentProject.title}" foi atualizada`
                    : `Metodologia pai "${parentProject.title}" avançou (v${parentProject.methodology_version ?? 1} > v${project.derived_from_methodology_version ?? 1})`}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => onOpenProject(parentProject.id)}
                className="px-2.5 py-1 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer text-[11px]"
              >
                Abrir principal
              </button>
              <button
                type="button"
                onClick={() => setDismissedParentBanner(true)}
                className="px-2 py-1 rounded-lg border border-border-subtle text-fg-secondary hover:text-fg cursor-pointer text-[11px]"
              >
                Dispensar
              </button>
            </div>
          </div>
        )}

        {/* MOBILE (< md): Strip Horizontal em 1 linha rolável */}
        <div
          className="flex md:hidden items-center gap-1.5 overflow-x-auto pb-0.5"
          role="tablist"
          aria-label="Etapas do projeto no mobile"
        >
          {STAGE_ITEMS.map((stageItem) => {
            const isSelected = stageItem.matchesPhases.includes(activeTab);
            const stageStartIdx = PHASE_ORDER.indexOf(stageItem.id);
            const isCurrent = stageItem.matchesPhases.includes(project.phase);
            const isDone =
              stageItem.id === 'revisao' ? isLockedApproved : currentPhaseIdx > stageStartIdx;

            return (
              <button
                key={stageItem.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-current={isSelected ? 'step' : undefined}
                onClick={() =>
                  onSelectStage(
                    stageItem.id === 'revisao' && project.phase === 'aprovado'
                      ? 'aprovado'
                      : stageItem.id
                  )
                }
                className={`shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  isSelected
                    ? 'backdrop-card-inner border-accent-primary text-[var(--accent-primary-text)]'
                    : isCurrent
                      ? 'border-accent-primary/40 text-fg'
                      : 'border-border-subtle text-fg-secondary hover:text-fg'
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-black border ${
                    isDone
                      ? 'border-emerald-500/50 text-emerald-700 dark:text-emerald-300'
                      : isSelected || isCurrent
                        ? 'border-accent-primary bg-accent-primary text-on-accent-primary'
                        : 'border-border-subtle text-fg-muted'
                  }`}
                >
                  {isDone ? '✓' : stageItem.order}
                </span>
                <span className="whitespace-nowrap">
                  {isSimple ? stageItem.simpleTitle : stageItem.complexTitle}
                </span>
              </button>
            );
          })}
        </div>

        {/* DESKTOP (md+): Stepper Vertical Compacto na Sidebar */}
        <div
          className="hidden md:block space-y-1"
          role="tablist"
          aria-label="Etapas do projeto"
        >
          {STAGE_ITEMS.map((stageItem) => {
            const isSelected = stageItem.matchesPhases.includes(activeTab);
            const stageStartIdx = PHASE_ORDER.indexOf(stageItem.id);
            const isCurrent = stageItem.matchesPhases.includes(project.phase);
            const isDone =
              stageItem.id === 'revisao' ? isLockedApproved : currentPhaseIdx > stageStartIdx;

            const statusLabel =
              isLockedApproved && stageItem.id === 'revisao'
                ? 'Finalizado'
                : isDone
                  ? 'Concluída'
                  : isCurrent
                    ? 'Atual'
                    : '';

            return (
              <button
                key={stageItem.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-current={isSelected ? 'step' : undefined}
                onClick={() =>
                  onSelectStage(
                    stageItem.id === 'revisao' && project.phase === 'aprovado'
                      ? 'aprovado'
                      : stageItem.id
                  )
                }
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  isSelected
                    ? 'backdrop-card-inner border-accent-primary ring-1 ring-accent-primary/25'
                    : 'border-transparent hover:border-border-subtle hover:bg-surface-hover/40'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 border ${
                      isDone
                        ? 'border-emerald-500/50 text-emerald-700 dark:text-emerald-300'
                        : isSelected || isCurrent
                          ? 'border-accent-primary bg-accent-primary text-on-accent-primary'
                          : 'border-border-subtle text-fg-muted'
                    }`}
                  >
                    {isDone ? '✓' : stageItem.order}
                  </span>
                  <span
                    className={`text-xs font-bold truncate ${
                      isSelected ? 'text-[var(--accent-primary-text)]' : 'text-fg'
                    }`}
                  >
                    {isSimple ? stageItem.simpleTitle : stageItem.complexTitle}
                  </span>
                </div>
                {statusLabel && (
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                      isDone
                        ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                        : 'text-[var(--accent-primary-text)] bg-[var(--accent-primary)]/10'
                    }`}
                  >
                    {statusLabel}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Faixa de Ação Principal + Ferramentas Secundárias (Mobile horizontal / Desktop vertical) */}
        <div className="pt-2 border-t border-border-subtle text-xs space-y-2">
          <div className="hidden md:block space-y-2">
            {renderPrimaryAdvanceButton(true)}
            {renderToolsButtons(true)}
          </div>

          <div className="flex md:hidden flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {renderPrimaryAdvanceButton(false)}
            </div>
            {renderToolsButtons(false)}
          </div>
        </div>

        {/* Gaveta exclusiva: Árvore de Ramos + Criar novo ramo */}
        {expandedPanel === 'derived' && (
          <div className="pt-2.5 border-t border-border-subtle space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-fg flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[15px] text-[var(--accent-primary-text)]">
                  account_tree
                </span>
                <span>{isSimple ? 'Ramos do projeto' : 'Árvore de Ramos'}</span>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setDeriveError(null);
                  setDeriveFormOpen((v) => !v);
                }}
                className="px-2.5 py-1 rounded-lg bg-accent-secondary text-on-accent-secondary font-bold cursor-pointer text-[11px]"
              >
                + Novo ramo
              </button>
            </div>

            {parentProject && (
              <div className="py-1.5 border-t border-border-subtle flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase text-fg-muted block">
                    {isSimple ? 'Ramo principal' : 'Ramo Pai'}
                  </span>
                  <span className="font-bold text-fg truncate block">{parentProject.title}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenProject(parentProject.id)}
                  className="text-[11px] font-bold text-[var(--accent-primary-text)] hover:underline cursor-pointer shrink-0"
                >
                  Abrir →
                </button>
              </div>
            )}

            {deriveFormOpen && (
              <form
                onSubmit={handleCreateDerived}
                className="py-2 border-t border-border-subtle space-y-2"
              >
                <input
                  type="text"
                  value={deriveTitle}
                  onChange={(e) => setDeriveTitle(e.target.value)}
                  placeholder="Nome do novo ramo (ex.: Reels, Versão 2)..."
                  className="w-full px-2.5 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-fg"
                />
                <select
                  value={deriveType}
                  onChange={(e) => setDeriveType(e.target.value as StudioProjectType)}
                  aria-label="Tipo do novo ramo"
                  className="w-full px-2.5 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-fg"
                >
                  {PROJECT_TYPE_OPTIONS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                {deriveError && (
                  <p className="text-rose-600 dark:text-rose-400 font-semibold">{deriveError}</p>
                )}
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDeriveFormOpen(false)}
                    className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg-secondary hover:text-fg cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={deriving}
                    className="px-2.5 py-1 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-50"
                  >
                    {deriving ? 'Criando...' : 'Criar ramo'}
                  </button>
                </div>
              </form>
            )}

            {derivedProjects.length === 0 ? (
              <p className="text-[11px] text-fg-muted">
                Nenhum ramo criado ainda. Crie um novo ramo para trabalhar em uma variação sem alterar o principal.
              </p>
            ) : (
              <div className="divide-y divide-border-subtle border-t border-border-subtle">
                {derivedProjects.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => onOpenProject(child.id)}
                    className="w-full py-1.5 px-1 flex items-center justify-between gap-2 text-left hover:bg-surface-hover/40 cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="material-symbols-outlined text-[14px] text-fg-muted shrink-0">
                        subdirectory_arrow_right
                      </span>
                      <div className="min-w-0">
                        <span className="font-bold text-fg block truncate">{child.title}</span>
                        <span className="text-[10px] text-fg-muted">
                          {STUDIO_PROJECT_TYPE_LABELS[child.project_type] || child.project_type}
                        </span>
                      </div>
                    </div>
                    <span className="text-[11px] font-bold text-[var(--accent-primary-text)] shrink-0">
                      Abrir →
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Gaveta exclusiva (Modo Complexo): Histórico de Aprovações */}
        {!isSimple && expandedPanel === 'history' && (
          <div className="pt-2.5 border-t border-border-subtle space-y-2 text-xs">
            <h3 className="font-bold uppercase tracking-wider text-fg-secondary text-[10px]">
              Histórico de Aprovações
            </h3>
            {approvals.length === 0 ? (
              <p className="text-fg-muted text-[11px]">Nenhuma decisão registrada ainda.</p>
            ) : (
              <div className="divide-y divide-border-subtle max-h-44 overflow-y-auto">
                {approvals.map((a) => (
                  <div key={a.id} className="py-1.5 text-[11px]">
                    <strong>{a.gate}</strong> • {a.decision} por <strong>{a.decider_name}</strong>
                    {a.notes_markdown && <p className="text-fg-muted mt-0.5">{a.notes_markdown}</p>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {footerSlot}
      </div>
    </div>
  );
}

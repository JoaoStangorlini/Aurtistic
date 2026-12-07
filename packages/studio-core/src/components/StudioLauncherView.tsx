// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useStudio } from './StudioContext';
import {
  StudioTransferModal,
  type StudioTransferModalSource,
} from './StudioTransferModal';
import {
  StudioModeToggle,
  STUDIO_PROJECT_TYPE_LABELS,
  useStudioMode,
} from './StudioModeContext';
import { useOrganizationBrand } from './OrganizationBrandProvider';
import { getOrgStudioTemplates } from './studio-presets';
import {
  ASPECT_DIMENSIONS,
  type AspectRatioKey,
  type StudioDraft,
  type StudioSlide,
  type StudioTemplate,
} from './types';
import { sanitizeCustomTemplate } from './studio-helpers';
import { StudioOrgProjectsHub } from './StudioOrgProjectsHub';
import { useStudioHostAdapter } from '../host-adapter';
import {
  mergeDimensionsWithOrganizations,
  type DimensionOrganizationInput,
} from '../lib/dimensions-helper';
import type { StudioProjectSummary, StudioProjectType } from '../types/studio-projects';

type LauncherSection = 'sugestao' | 'elaboracao' | 'criacao' | 'projects' | 'drafts' | 'continue';

const PROJECT_TYPE_OPTIONS = Object.entries(STUDIO_PROJECT_TYPE_LABELS) as Array<
  [StudioProjectType, string]
>;

export function StudioLauncherView({ orgSlug }: { orgSlug?: string | null }) {
  const adapter = useStudioHostAdapter();
  const {
    drafts,
    loadDraft,
    loadTemplate,
    resetToBlank,
    renameDraft,
    duplicateDraft,
    moveDraftToTrash,
    restoreDraftFromTrash,
    deleteDraftSlot,
    scope,
    organizationId,
    openProject,
    setActiveProjectId,
    loadProjectCanvas,
    resumableSession,
    resumeLastSession,
    dismissResumableSession,
  } = useStudio();
  const [renamingDraftKey, setRenamingDraftKey] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [transferSource, setTransferSource] = useState<StudioTransferModalSource | null>(null);
  const [showAllDrafts, setShowAllDrafts] = useState(false);
  const [openCardMenuKey, setOpenCardMenuKey] = useState<string | null>(null);
  const [showTrashView, setShowTrashView] = useState(false);
  const [trashDrafts, setTrashDrafts] = useState<StudioDraft[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const [isOrgAdminForTrash, setIsOrgAdminForTrash] = useState(false);

  useEffect(() => {
    if (!openCardMenuKey) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-draft-card-menu]')) return;
      setOpenCardMenuKey(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenCardMenuKey(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openCardMenuKey]);

  const loadTrashDrafts = async () => {
    if (!adapter.drafts.listTrash) return;
    setTrashLoading(true);
    try {
      const res = await adapter.drafts.listTrash({
        scope,
        orgSlug: isPersonal ? undefined : orgSlug || tokens.themeId,
      });
      setTrashDrafts(Array.isArray(res.drafts) ? res.drafts : []);
      setIsOrgAdminForTrash(Boolean(res.isOrgAdmin) || isPersonal);
    } finally {
      setTrashLoading(false);
    }
  };
  const { isSimple } = useStudioMode();
  const { tokens } = useOrganizationBrand();
  const isPersonal = scope === 'personal' || !organizationId;

  const [activeSection, setActiveSection] = useState<LauncherSection | null>(
    isPersonal ? 'criacao' : isSimple ? null : 'sugestao'
  );
  const [simpleCreateMode, setSimpleCreateMode] = useState<'ideia' | 'material'>('ideia');
  const [criacaoSubTab, setCriacaoSubTab] = useState<'zero' | 'org'>('zero');
  const [createCategory, setCreateCategory] = useState<'imagem' | 'grafica' | 'video'>('imagem');
  const [videoLaunchTitle, setVideoLaunchTitle] = useState('');
  const [videoLaunching, setVideoLaunching] = useState(false);
  const [videoLaunchError, setVideoLaunchError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null);
  const [serverTemplates, setServerTemplates] = useState<StudioTemplate[]>([]);
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [promotingDraft, setPromotingDraft] = useState<StudioDraft | null>(null);

  const [orgProjects, setOrgProjects] = useState<StudioProjectSummary[]>([]);
  const [userOrganizations, setUserOrganizations] = useState<DimensionOrganizationInput[]>([]);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickNotes, setQuickNotes] = useState('');
  const [quickType, setQuickType] = useState<StudioProjectType>('post');
  const [quickCreating, setQuickCreating] = useState(false);
  const [quickError, setQuickError] = useState<string | null>(null);

  const effectiveScopeKey = isPersonal ? 'personal' : orgSlug || tokens.themeId || 'default';
  const storageDefaultKey = `aurtistic_studio_default_${effectiveScopeKey}`;

  const savedDefaultTemplate = useMemo(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem(storageDefaultKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const res = sanitizeCustomTemplate(parsed);
      return res.ok ? res.sanitized : null;
    } catch {
      return null;
    }
  }, [storageDefaultKey, showConfigModal]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (localStorage.getItem(storageDefaultKey)) return;
    let active = true;
    adapter.auth
      .getUserFeatureConfig?.()
      .then((cfg) => {
        if (!active || !cfg) return;
        const map = cfg.studio_default_template as Record<string, StudioSlide> | undefined;
        const remoteSlide = map?.[effectiveScopeKey];
        if (remoteSlide) {
          const res = sanitizeCustomTemplate(remoteSlide);
          if (res.ok) {
            localStorage.setItem(storageDefaultKey, JSON.stringify(res.sanitized));
            setShowConfigModal((prev) => prev);
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [storageDefaultKey, effectiveScopeKey, adapter]);

  const effectiveSlug = isPersonal ? 'personal' : orgSlug || tokens.themeId;
  const localTemplates = getOrgStudioTemplates(effectiveSlug, tokens);

  useEffect(() => {
    adapter.templates
      .listOrg(effectiveSlug)
      .then((templates) => {
        if (Array.isArray(templates)) setServerTemplates(templates);
      })
      .catch(() => {});
  }, [effectiveSlug, adapter]);

  useEffect(() => {
    let cancelled = false;
    adapter.projects.list(isPersonal ? null : organizationId ?? null).then((res) => {
      if (!cancelled && res.ok) setOrgProjects(res.projects);
    });
    return () => {
      cancelled = true;
    };
  }, [isPersonal, organizationId, adapter]);

  useEffect(() => {
    if (!adapter.projects.listUserOrganizations) return;
    let cancelled = false;
    adapter.projects
      .listUserOrganizations()
      .then((orgs) => {
        if (!cancelled && Array.isArray(orgs)) {
          setUserOrganizations(orgs);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [adapter]);

  const mergedOrgDimensions = useMemo(
    () =>
      mergeDimensionsWithOrganizations(
        orgProjects.map((p) => p.dimensao || '').filter(Boolean),
        userOrganizations
      ),
    [orgProjects, userOrganizations]
  );
  void mergedOrgDimensions;

  const allTemplates = [...localTemplates, ...serverTemplates];

  const handleQuickCreateProject = async (
    initialPhase: 'sugestao' | 'elaboracao' | 'criacao'
  ) => {
    if ((!isPersonal && !organizationId) || !quickTitle.trim()) {
      setQuickError('Informe um título para começar.');
      return;
    }
    setQuickCreating(true);
    setQuickError(null);
    const res = await adapter.projects.create({
      organizationId: isPersonal ? null : organizationId ?? null,
      title: quickTitle.trim(),
      projectType:
        initialPhase === 'elaboracao'
          ? quickType === 'post'
            ? 'roteiro'
            : quickType
          : quickType,
      initialPhase,
      objectivesMarkdown: initialPhase === 'sugestao' ? quickNotes.trim() : '',
      initialScript: initialPhase === 'elaboracao' ? quickNotes.trim() : '',
    });
    setQuickCreating(false);
    if (res.ok && res.project) {
      setQuickTitle('');
      setQuickNotes('');
      openProject(res.project.id);
    } else {
      setQuickError(res.error || 'Erro ao criar projeto.');
    }
  };

  const handleActionWithSlotCheck = (action: () => void) => {
    if (drafts.length >= 3) {
      setPendingAction(() => action);
    } else {
      action();
    }
  };

  const toggleSection = (sec: LauncherSection) => {
    setActiveSection((curr) => (curr === sec ? null : sec));
  };

  const handleCreateNew = (aspect: AspectRatioKey, preferDefault = false) => {
    handleActionWithSlotCheck(() => {
      if (preferDefault && savedDefaultTemplate) {
        loadTemplate({
          id: savedDefaultTemplate.id || `tpl-default-${Date.now()}`,
          title: savedDefaultTemplate.title || 'Meu Padrão',
          orgSlug: effectiveSlug || 'personal',
          category: 'modelo',
          aspectRatio: aspect,
          previewUrl: '',
          slides: [{ ...savedDefaultTemplate, aspectRatio: aspect }],
        });
      } else {
        resetToBlank(aspect);
      }
    });
  };

  const handleCreateVideoFromLauncher = async () => {
    const title = videoLaunchTitle.trim() || 'Novo Vídeo do Studio';
    if (isPersonal || !organizationId) {
      setVideoLaunchError(null);
      if (typeof window !== 'undefined') {
        try {
          window.sessionStorage.setItem('aurtistic_personal_video_title', title);
        } catch {
          // ignore storage error
        }
      }
      setVideoLaunchTitle('');
      setActiveProjectId(null);
      loadProjectCanvas([], '16:9', 'video');
      return;
    }
    setVideoLaunching(true);
    setVideoLaunchError(null);
    const res = await adapter.projects.create({
      organizationId,
      title,
      projectType: 'video',
      initialPhase: 'criacao',
    });
    setVideoLaunching(false);
    if (res.ok && res.project) {
      setVideoLaunchTitle('');
      setActiveProjectId(res.project.id);
      loadProjectCanvas([], '16:9', 'video');
    } else {
      setVideoLaunchError(res.error || 'Erro ao criar projeto de vídeo.');
    }
  };

  const isContinueSectionOpen =
    activeSection === 'continue' || activeSection === 'projects' || activeSection === 'drafts';

  const renderCreateMaterialBody = () => (
    <div className="pt-3 pb-4 space-y-4 animate-in fade-in">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="inline-flex items-center gap-1 rounded-xl border border-border-subtle backdrop-card-inner p-1">
          <button
            type="button"
            onClick={() => setCriacaoSubTab('zero')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              criacaoSubTab === 'zero'
                ? 'bg-accent-primary text-on-accent-primary'
                : 'text-fg-secondary hover:text-fg'
            }`}
          >
            Do Zero
          </button>
          <button
            type="button"
            onClick={() => setCriacaoSubTab('org')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              criacaoSubTab === 'org'
                ? 'bg-accent-primary text-on-accent-primary'
                : 'text-fg-secondary hover:text-fg'
            }`}
          >
            {isPersonal ? 'Padrão / Modelos' : 'Modelos da organização'}
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowConfigModal(true)}
          className="px-2.5 py-1.5 rounded-xl border border-border-subtle backdrop-card-inner hover:bg-surface-hover text-[11px] font-bold text-fg-secondary hover:text-fg flex items-center gap-1 cursor-pointer"
        >
          <span className="material-symbols-outlined text-[14px]">settings</span>
          <span>Configurar padrão</span>
        </button>
      </div>

      {criacaoSubTab === 'zero' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border-subtle backdrop-card-inner p-1">
            {(
              [
                { id: 'imagem', label: 'Editor de Imagens', icon: 'image' },
                { id: 'grafica', label: 'Editor Gráfico', icon: 'print' },
                { id: 'video', label: 'Editor de Vídeos', icon: 'movie' },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setCreateCategory(mode.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  createCategory === mode.id
                    ? 'bg-accent-primary text-on-accent-primary'
                    : 'text-fg-secondary hover:text-fg'
                }`}
              >
                <span className="material-symbols-outlined text-[15px]">{mode.icon}</span>
                <span>{mode.label}</span>
              </button>
            ))}
          </div>

          {createCategory === 'imagem' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {(['1:1', '4:5', '9:16', '16:9'] as AspectRatioKey[]).map((aspect) => {
                const dim = ASPECT_DIMENSIONS[aspect];
                return (
                  <button
                    key={aspect}
                    type="button"
                    onClick={() => handleCreateNew(aspect, false)}
                    className="p-3 rounded-xl border border-border-subtle backdrop-card-inner hover:border-accent-primary hover:bg-surface-hover transition-colors flex sm:flex-col items-center sm:justify-center gap-2.5 sm:gap-1.5 cursor-pointer group text-left sm:text-center w-full"
                  >
                    <div
                      className="border-2 border-border-strong group-hover:border-accent-primary rounded-xs transition-colors shrink-0"
                      style={{
                        width: aspect === '16:9' ? 28 : aspect === '9:16' ? 16 : 22,
                        height:
                          aspect === '16:9' ? 16 : aspect === '9:16' ? 28 : aspect === '4:5' ? 26 : 22,
                      }}
                    />
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-fg block truncate">{dim.label}</span>
                      <span className="text-[10px] font-mono text-fg-muted">
                        {aspect === '1:1'
                          ? '1080 × 1080 px'
                          : aspect === '4:5'
                            ? '1080 × 1350 px'
                            : aspect === '9:16'
                              ? '1080 × 1920 px'
                              : aspect === '16:9'
                                ? '1920 × 1080 px'
                                : `${dim.width} × ${dim.height} px`}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {createCategory === 'grafica' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {(['a4', 'a3', 'panfleto', 'custom'] as AspectRatioKey[]).map((aspect) => {
                const dim = ASPECT_DIMENSIONS[aspect];
                return (
                  <button
                    key={aspect}
                    type="button"
                    onClick={() => handleCreateNew(aspect, false)}
                    className="p-3 rounded-xl border border-border-subtle backdrop-card-inner hover:border-accent-primary hover:bg-surface-hover transition-colors flex sm:flex-col items-center sm:justify-center gap-2.5 sm:gap-1.5 cursor-pointer group text-left sm:text-center w-full"
                  >
                    <div
                      className="border-2 border-border-strong group-hover:border-accent-primary rounded-xs transition-colors shrink-0"
                      style={{
                        width: aspect === 'custom' ? 24 : 20,
                        height: aspect === 'custom' ? 24 : 28,
                      }}
                    />
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-fg block truncate">{dim.label}</span>
                      <span className="text-[10px] font-mono text-fg-muted">
                        {aspect === 'a4'
                          ? '210×297mm'
                          : aspect === 'a3'
                            ? '297×420mm'
                            : aspect === 'panfleto'
                              ? 'A4 / Trifold'
                              : 'mm · cm · px'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {createCategory === 'video' && (
            <div className="space-y-3">
              <div className="p-3 rounded-xl border border-border-subtle backdrop-card-inner space-y-2.5">
                <p className="text-xs text-fg-secondary">
                  {!isPersonal && organizationId
                    ? 'Monte vídeos com timeline em 60 FPS, faixas de áudio e legendas vinculados ao projeto da equipe.'
                    : 'Monte vídeos pessoais com timeline em 60 FPS, faixas de áudio e legendas com rascunho local automático.'}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={videoLaunchTitle}
                    onChange={(e) => setVideoLaunchTitle(e.target.value)}
                    placeholder="Nome do vídeo (ex.: Reels do experimento)"
                    className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-app border border-border-subtle text-xs text-fg focus:outline-none focus:border-accent-primary"
                  />
                  <button
                    type="button"
                    disabled={videoLaunching}
                    onClick={() => void handleCreateVideoFromLauncher()}
                    className="px-3.5 py-2 rounded-lg bg-accent-primary text-on-accent-primary text-xs font-black hover:bg-accent-primary-hover transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {videoLaunching ? 'Abrindo...' : 'Abrir Editor de Vídeos →'}
                  </button>
                </div>
                {videoLaunchError && (
                  <p className="text-[11px] text-red-400 font-bold">{videoLaunchError}</p>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {savedDefaultTemplate && (
            <button
              type="button"
              onClick={() => handleCreateNew(savedDefaultTemplate.aspectRatio || '1:1', true)}
              className="w-full py-2.5 px-3 rounded-xl border border-accent-secondary backdrop-card-inner hover:bg-surface-hover flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <div>
                <span className="text-[10px] font-mono font-bold uppercase text-[var(--accent-secondary-text)] block">
                  Padrão salvo
                </span>
                <span className="text-xs font-bold text-fg">{savedDefaultTemplate.title}</span>
              </div>
              <span className="text-xs font-black text-[var(--accent-primary-text)]">Abrir →</span>
            </button>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {allTemplates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => handleActionWithSlotCheck(() => loadTemplate(tpl))}
                className="p-3 rounded-xl border border-border-subtle backdrop-card-inner hover:border-accent-primary hover:bg-surface-hover transition-colors cursor-pointer flex items-center justify-between gap-2 text-left"
              >
                <div className="min-w-0">
                  <span className="text-[10px] font-mono text-fg-muted">{tpl.aspectRatio}</span>
                  <h3 className="text-xs font-bold text-fg truncate">{tpl.title}</h3>
                </div>
                <span className="px-2 py-1 rounded-lg text-[11px] font-bold bg-accent-primary text-on-accent-primary shrink-0">
                  Usar
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {!isPersonal && orgProjects.filter((p) => p.phase === 'criacao').length > 0 && (
        <div className="pt-3 border-t border-border-subtle space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted block mb-1">
            {isSimple ? 'Materiais prontos para montar' : 'Projetos em Criação'}
          </span>
          <div className="divide-y divide-border-subtle">
            {orgProjects
              .filter((p) => p.phase === 'criacao')
              .slice(0, 4)
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => openProject(p.id)}
                  className="w-full flex items-center justify-between py-2 px-1 hover:bg-surface-hover/50 text-xs text-left cursor-pointer transition-colors"
                >
                  <span className="font-bold text-fg truncate">{p.title}</span>
                  <span className="text-[11px] text-[var(--accent-primary-text)] font-bold shrink-0">
                    {isSimple ? 'Abrir editor →' : 'Abrir Canvas →'}
                  </span>
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );

  const renderPersonalDraftsList = () => {
    if (drafts.length === 0) {
      return (
        <div className="py-4 text-xs text-fg-muted space-y-1.5">
          <p className="font-semibold text-fg">Você ainda não tem rascunhos salvos.</p>
          <p>
            Escolha <strong>Criar nova arte</strong> abaixo para iniciar do zero ou a partir de um modelo.
          </p>
        </div>
      );
    }

    const sorted = [...drafts].sort(
      (a, b) => (Date.parse(b.updatedAt || '0') || 0) - (Date.parse(a.updatedAt || '0') || 0)
    );
    return (
      <div className="divide-y divide-border-subtle">
        {sorted.map((draft) => {
          const editorLabel =
            draft.editorType === 'grafica'
              ? 'Gráfico'
              : draft.editorType === 'video'
                ? 'Vídeo'
                : 'Imagem';
          const isPublished = draft.draftStatus === 'published';
          const rowKey = `list-${draft.dbId || draft.draftId || draft.id || draft.slotIndex}`;
          const isRenaming = renamingDraftKey === rowKey;
          return (
            <div
              key={rowKey}
              className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-fg-muted">
                  <span className="font-bold text-[var(--accent-secondary-text)]">
                    {editorLabel.toUpperCase()}
                  </span>
                  <span
                    className={`px-1.5 py-0.2 rounded font-bold uppercase ${
                      isPublished
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'bg-amber-500/15 text-amber-400'
                    }`}
                  >
                    {isPublished ? 'Publicado' : 'Rascunho'}
                  </span>
                  <span>•</span>
                  <span>{draft.aspectRatio}</span>
                  <span>•</span>
                  <span>
                    {new Date(draft.updatedAt).toLocaleString('pt-BR', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                {isRenaming ? (
                  <input
                    type="text"
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const clean = renameValue.trim();
                        if (clean) void renameDraft({ draftId: draft.dbId || draft.draftId || draft.id, slotIndex: draft.slotIndex }, clean);
                        setRenamingDraftKey(null);
                      } else if (e.key === 'Escape') {
                        setRenamingDraftKey(null);
                      }
                    }}
                    onBlur={() => {
                      const clean = renameValue.trim();
                      if (clean && clean !== draft.title) {
                        void renameDraft({ draftId: draft.dbId || draft.draftId || draft.id, slotIndex: draft.slotIndex }, clean);
                      }
                      setRenamingDraftKey(null);
                    }}
                    autoFocus
                    maxLength={120}
                    className="mt-1 w-full max-w-xs px-2 py-0.5 rounded bg-app border border-accent-primary text-xs font-bold text-fg focus:outline-hidden"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => loadDraft(draft)}
                    className="text-left cursor-pointer w-full min-w-0 group"
                  >
                    <span className="text-xs font-bold text-fg group-hover:text-[var(--accent-primary-text)] block truncate">
                      {draft.title || `Rascunho · ${editorLabel}`}
                    </span>
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2.5 shrink-0 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setRenameValue(draft.title || '');
                    setRenamingDraftKey(rowKey);
                  }}
                  title="Renomear rascunho"
                  className="p-1 rounded-lg text-fg-muted hover:text-fg hover:bg-surface-hover cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[15px]">edit</span>
                </button>
                {!isPersonal && organizationId && (
                  <button
                    type="button"
                    onClick={() => {
                      setPromotingDraft(draft);
                      setActiveSection('projects');
                    }}
                    className="text-[var(--accent-secondary-text)] font-bold hover:underline cursor-pointer"
                  >
                    {isSimple ? 'Enviar para a equipe' : 'Enviar p/ Org'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => loadDraft(draft)}
                  className="px-2.5 py-1 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer"
                >
                  Continuar →
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const renderQuickIdeaForm = (showPhaseList: boolean) => (
    <div className="pt-3 pb-4 space-y-3 animate-in fade-in">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <input
          type="text"
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder={
            isSimple
              ? 'Dê um nome para sua ideia ou material...'
              : 'Título da sugestão ou ideia...'
          }
          className="sm:col-span-2 px-3 py-2 rounded-xl backdrop-card-inner border border-border-subtle text-xs text-fg focus:outline-none focus:border-accent-primary"
        />
        <select
          value={quickType}
          onChange={(e) => setQuickType(e.target.value as StudioProjectType)}
          aria-label="Formato do material"
          className="px-3 py-2 rounded-xl backdrop-card-inner border border-border-subtle text-xs text-fg focus:outline-none focus:border-accent-primary"
        >
          {PROJECT_TYPE_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <textarea
        rows={2}
        value={quickNotes}
        onChange={(e) => setQuickNotes(e.target.value)}
        placeholder={
          isSimple
            ? 'Explique em poucas palavras o objetivo e o público (opcional)...'
            : 'Objetivos e metodologia proposta (opcional)...'
        }
        className="w-full px-3 py-2 rounded-xl backdrop-card-inner border border-border-subtle text-xs text-fg focus:outline-none focus:border-accent-primary"
      />
      {quickError && <p className="text-xs text-rose-600 dark:text-rose-400 font-bold">{quickError}</p>}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={quickCreating}
          onClick={() => handleQuickCreateProject('sugestao')}
          className="px-4 py-2 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold text-xs disabled:opacity-50 cursor-pointer"
        >
          {quickCreating
            ? 'Criando...'
            : isSimple
              ? 'Começar planejamento →'
              : 'Criar Sugestão →'}
        </button>
      </div>
      {showPhaseList && orgProjects.filter((p) => p.phase === 'sugestao').length > 0 && (
        <div className="pt-2 border-t border-border-subtle space-y-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted block">
            Abertos em Sugestão
          </span>
          <div className="divide-y divide-border-subtle">
            {orgProjects
              .filter((p) => p.phase === 'sugestao')
              .slice(0, 4)
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => openProject(p.id)}
                  className="w-full flex items-center justify-between py-2 px-1 hover:bg-surface-hover/50 text-xs text-left cursor-pointer"
                >
                  <span className="font-bold text-fg truncate">{p.title}</span>
                  <span className="text-[11px] text-[var(--accent-primary-text)] font-bold shrink-0">
                    Abrir →
                  </span>
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-5 py-4 px-2 sm:px-4 max-w-4xl mx-auto w-full animate-in fade-in">
      {/* Cabeçalho: plano em temas limpos; card único automático no Show de Física e HS */}
      <header className="backdrop-card border-b border-border-subtle pb-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border-subtle">
          <div className="flex items-center gap-2 min-w-0">
            <span className="material-symbols-outlined text-[20px] text-[var(--accent-primary-text)] shrink-0">
              {isPersonal ? 'person' : 'corporate_fare'}
            </span>
            <span className="text-xs font-mono font-bold uppercase tracking-wider text-fg truncate">
              {isPersonal ? 'Espaço Criativo' : tokens.displayName || 'Organização'}
            </span>
          </div>

          <StudioModeToggle />
        </div>

        <div className="space-y-1">
          <span className="text-xs font-mono font-bold uppercase tracking-widest text-[var(--accent-secondary-text)]">
            {isPersonal ? 'ESTÚDIO ISOLADO' : tokens.badgeTag}
          </span>
          <h1 className="text-2xl md:text-3xl font-black text-fg">
            {isPersonal ? 'Designer' : 'HUB Studio'}
          </h1>
          <p className="text-xs text-fg-muted">
            {isPersonal
              ? 'Crie artes, carrosséis, peças gráficas e vídeos salvos no seu Cofre.'
              : isSimple
                ? 'Escolha Criar ou Continuar abaixo para iniciar um material ou retomar seu trabalho.'
                : 'Gerencie projetos em 5 fases, roteiros colaborativos, versões e criação visual.'}
          </p>
        </div>
      </header>

      {resumableSession && (
        <div
          role="region"
          aria-label="Continuar de onde parou"
          className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl border border-[var(--accent-primary)]/35 bg-[var(--accent-primary)]/10 text-xs animate-in fade-in duration-200"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="material-symbols-outlined text-[18px] text-[var(--accent-primary-text)] shrink-0">
              play_circle
            </span>
            <div className="min-w-0">
              <span className="font-bold text-fg">Continuar de onde parou: </span>
              <span className="text-fg-secondary truncate">{resumableSession.title}</span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={resumeLastSession}
              className="px-3 py-1 rounded-xl bg-[var(--accent-primary)] text-[var(--on-accent-primary)] font-bold hover:brightness-110 transition-all cursor-pointer"
            >
              Retomar
            </button>
            <button
              type="button"
              onClick={dismissResumableSession}
              aria-label="Dispensar aviso"
              title="Dispensar"
              className="p-1 rounded-lg text-fg-muted hover:text-fg hover:bg-surface-hover transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[16px]">close</span>
            </button>
          </div>
        </div>
      )}

      {/* Continuar de onde parou / Lixeira da Organização */}
      {(drafts.length > 0 || showTrashView) && (
        <section className="rounded-2xl border border-border-subtle bg-surface/90 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <span className="material-symbols-outlined text-[18px] text-[var(--accent-primary-text)] shrink-0">
                {showTrashView ? 'delete_outline' : 'history'}
              </span>
              <span className="text-xs font-black uppercase tracking-wider text-fg">
                {showTrashView
                  ? isPersonal
                    ? 'Lixeira de Rascunhos'
                    : 'Lixeira da Organização'
                  : 'Continuar de onde parou'}
              </span>
              <span className="text-[10px] font-mono text-fg-muted hidden sm:inline">
                {showTrashView
                  ? '· Rascunhos movidos para lixeira'
                  : `· ${drafts.length} rascunho(s) no Cofre`}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !showTrashView;
                  setShowTrashView(next);
                  if (next) void loadTrashDrafts();
                }}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                  showTrashView
                    ? 'border-accent-primary bg-accent-primary/15 text-[var(--accent-primary-text)]'
                    : 'border-border-subtle bg-app text-fg-muted hover:text-fg'
                }`}
              >
                <span className="material-symbols-outlined text-[14px]">
                  {showTrashView ? 'arrow_back' : 'delete'}
                </span>
                <span>{showTrashView ? 'Voltar aos Rascunhos' : isPersonal ? 'Lixeira' : 'Lixeira da Org'}</span>
              </button>
            </div>
          </div>

          {showTrashView ? (
            trashLoading ? (
              <div className="py-6 text-center text-xs text-fg-muted">Carregando lixeira...</div>
            ) : trashDrafts.length === 0 ? (
              <div className="py-6 text-center text-xs text-fg-muted">
                Nenhum rascunho na lixeira.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {trashDrafts.map((td) => {
                  const tKey = `trash-${td.dbId || td.draftId || td.id}`;
                  return (
                    <div
                      key={tKey}
                      className="flex flex-col justify-between gap-2 p-3 rounded-xl border border-border-subtle bg-app/70"
                    >
                      <div className="min-w-0">
                        <span className="text-xs font-bold text-fg block truncate">{td.title || 'Rascunho'}</span>
                        <span className="text-[10px] text-fg-muted block truncate">
                          {td.aspectRatio} · {td.slides?.length || 1} tela(s)
                          {td.deletedAt
                            ? ` · Movido em ${new Date(td.deletedAt).toLocaleDateString('pt-BR')}`
                            : ''}
                        </span>
                      </div>
                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await restoreDraftFromTrash(td);
                            if (ok) {
                              setTrashDrafts((prev) => prev.filter((x) => (x.dbId || x.draftId || x.id) !== (td.dbId || td.draftId || td.id)));
                            }
                          }}
                          className="px-2.5 py-1 rounded-lg bg-accent-primary/15 text-[var(--accent-primary-text)] text-[11px] font-bold hover:bg-accent-primary/25 cursor-pointer"
                        >
                          Restaurar
                        </button>
                        {(isOrgAdminForTrash || isPersonal) && (
                          <button
                            type="button"
                            onClick={() => {
                              deleteDraftSlot(td.slotIndex, {
                                draftId: td.draftId || td.id,
                                dbId: td.dbId,
                                storageKey: td.storageKey,
                              });
                              setTrashDrafts((prev) =>
                                prev.filter((x) => (x.dbId || x.draftId || x.id) !== (td.dbId || td.draftId || td.id))
                              );
                            }}
                            className="px-2.5 py-1 rounded-lg bg-red-500/15 text-red-500 text-[11px] font-bold hover:bg-red-500/25 cursor-pointer"
                          >
                            Excluir definitivamente
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(() => {
                  const sortedDrafts = [...drafts].sort(
                    (a, b) => (Date.parse(b.updatedAt || '0') || 0) - (Date.parse(a.updatedAt || '0') || 0)
                  );
                  const visibleDrafts = showAllDrafts ? sortedDrafts : sortedDrafts.slice(0, 9);
                  return visibleDrafts.map((d) => {
                    const edLabel =
                      d.editorType === 'grafica'
                        ? 'Gráfico'
                        : d.editorType === 'video'
                          ? 'Vídeo'
                          : 'Imagem';
                    const isPub = d.draftStatus === 'published';
                    const cardKey = `resume-${d.dbId || d.draftId || d.id || d.slotIndex}`;
                    const isRenamingCard = renamingDraftKey === cardKey;
                    const isMenuOpen = openCardMenuKey === cardKey;
                    return (
                      <div
                        key={cardKey}
                        className="relative flex items-center justify-between gap-2 p-2.5 rounded-xl border border-border-subtle bg-app/70 hover:bg-surface-hover hover:border-[var(--accent-primary-text)]/50 text-left transition-all group"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 mb-0.5">
                            <span className="text-[9px] font-mono font-bold uppercase text-[var(--accent-secondary-text)]">
                              {edLabel}
                            </span>
                            <span
                              className={`px-1 py-0.2 rounded text-[9px] font-bold uppercase ${
                                isPub ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'
                              }`}
                            >
                              {isPub ? 'Publicado' : 'Rascunho'}
                            </span>
                          </div>
                          {isRenamingCard ? (
                            <input
                              type="text"
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  const clean = renameValue.trim();
                                  if (clean) void renameDraft({ draftId: d.dbId || d.draftId || d.id, slotIndex: d.slotIndex }, clean);
                                  setRenamingDraftKey(null);
                                } else if (e.key === 'Escape') {
                                  setRenamingDraftKey(null);
                                }
                              }}
                              onBlur={() => {
                                const clean = renameValue.trim();
                                if (clean && clean !== d.title) {
                                  void renameDraft({ draftId: d.dbId || d.draftId || d.id, slotIndex: d.slotIndex }, clean);
                                }
                                setRenamingDraftKey(null);
                              }}
                              autoFocus
                              maxLength={120}
                              className="w-full px-1.5 py-0.5 rounded bg-surface border border-accent-primary text-xs font-bold text-fg focus:outline-hidden"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => loadDraft(d)}
                              className="text-left w-full min-w-0 cursor-pointer"
                            >
                              <span className="text-xs font-bold text-fg block truncate">{d.title}</span>
                              <span className="text-[10px] text-fg-muted block truncate">
                                {d.aspectRatio} · {d.slides?.length || 1} tela(s)
                                {d.updatedAt
                                  ? ` · ${new Date(d.updatedAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
                                  : ''}
                              </span>
                            </button>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0" data-draft-card-menu>
                          <button
                            type="button"
                            onClick={() => {
                              setRenameValue(d.title || '');
                              setRenamingDraftKey(cardKey);
                            }}
                            title="Renomear"
                            className="p-1 rounded-lg text-fg-muted hover:text-fg hover:bg-surface cursor-pointer opacity-70 group-hover:opacity-100"
                          >
                            <span className="material-symbols-outlined text-[14px]">edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setOpenCardMenuKey(isMenuOpen ? null : cardKey)}
                            title="Mais ações"
                            aria-expanded={isMenuOpen}
                            className="p-1 rounded-lg text-fg-muted hover:text-fg hover:bg-surface cursor-pointer opacity-80 group-hover:opacity-100"
                          >
                            <span className="material-symbols-outlined text-[16px]">more_vert</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => loadDraft(d)}
                            className="text-[11px] font-black text-[var(--accent-primary-text)] cursor-pointer group-hover:translate-x-0.5 transition-transform"
                          >
                            Retomar →
                          </button>

                          {isMenuOpen && (
                            <>
                              <div
                                className="fixed inset-0 z-40 bg-black/30 sm:hidden"
                                onClick={() => setOpenCardMenuKey(null)}
                              />
                              <div className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl border-t border-border-subtle bg-elevated p-3 space-y-1 shadow-2xl sm:absolute sm:inset-auto sm:right-2 sm:top-full sm:mt-1 sm:w-52 sm:rounded-xl sm:border sm:p-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenCardMenuKey(null);
                                    setTransferSource({
                                      type: 'draft',
                                      id: d.dbId || d.draftId || d.id || String(d.slotIndex),
                                      title: d.title || 'Rascunho',
                                      orgSlug: d.orgSlug ?? orgSlug ?? null,
                                      slotIndex: d.slotIndex,
                                      draftSnapshot: d,
                                    });
                                  }}
                                  className="w-full px-3 py-2 rounded-lg text-left text-xs font-medium text-fg hover:bg-surface-hover flex items-center gap-2 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[16px]">drive_file_move</span>
                                  <span>Mover / Copiar</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenCardMenuKey(null);
                                    void duplicateDraft(d);
                                  }}
                                  className="w-full px-3 py-2 rounded-lg text-left text-xs font-medium text-fg hover:bg-surface-hover flex items-center gap-2 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[16px]">content_copy</span>
                                  <span>Duplicar</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenCardMenuKey(null);
                                    void moveDraftToTrash(d);
                                  }}
                                  className="w-full px-3 py-2 rounded-lg text-left text-xs font-medium text-red-500 hover:bg-red-500/10 flex items-center gap-2 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined text-[16px]">delete</span>
                                  <span>{isPersonal ? 'Mover para Lixeira' : 'Mover para Lixeira da Org'}</span>
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
              {drafts.length > 9 && (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAllDrafts((v) => !v)}
                    className="px-3 py-1.5 rounded-xl border border-border-subtle bg-app text-xs font-bold text-fg-muted hover:text-fg hover:bg-surface-hover cursor-pointer transition-colors"
                  >
                    {showAllDrafts ? 'Ver menos' : `Ver todos (${drafts.length})`}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* ESCOPO PESSOAL (Projetos Pessoais + Rascunhos + Criar Arte) */}
      {isPersonal ? (
        <div className="divide-y divide-border-subtle backdrop-card-list">
          <section className="backdrop-card backdrop-card-compact py-1">
            <button
              type="button"
              onClick={() => toggleSection('projects')}
              aria-expanded={activeSection === 'projects'}
              className="w-full flex items-center justify-between py-3 px-1 text-left hover:bg-surface-hover/40 rounded-lg transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="material-symbols-outlined text-[22px] text-[var(--accent-primary-text)] shrink-0">
                  view_kanban
                </span>
                <div className="min-w-0">
                  <span className="text-sm font-black text-fg block">
                    Meus Projetos ({orgProjects.length})
                  </span>
                  <span className="text-[11px] text-fg-muted block truncate">
                    Projetos pessoais, pastas, branches e dimensões
                  </span>
                </div>
              </div>
              <span
                className={`material-symbols-outlined text-[20px] text-fg-muted transition-transform shrink-0 ${
                  activeSection === 'projects'
                    ? 'rotate-180 text-[var(--accent-primary-text)]'
                    : ''
                }`}
              >
                expand_more
              </span>
            </button>
            {activeSection === 'projects' && (
              <div className="pt-2 pb-4 px-1 animate-in fade-in">
                <StudioOrgProjectsHub
                  organizationId={null}
                  orgSlug="personal"
                  userOrganizations={userOrganizations}
                  promotingDraft={promotingDraft}
                  onClearPromotingDraft={() => setPromotingDraft(null)}
                />
              </div>
            )}
          </section>

          <section className="backdrop-card backdrop-card-compact py-1">
            <button
              type="button"
              onClick={() => toggleSection('drafts')}
              aria-expanded={activeSection === 'drafts'}
              className="w-full flex items-center justify-between py-3 text-left hover:bg-surface-hover/40 px-1 rounded-lg transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="material-symbols-outlined text-[22px] text-[var(--accent-secondary-text)] shrink-0">
                  drafts
                </span>
                <div className="min-w-0">
                  <span className="text-sm font-black text-fg block">
                    Meus rascunhos pessoais ({drafts.length}/3)
                  </span>
                  <span className="text-[11px] text-fg-muted block truncate">
                    Clique em qualquer rascunho para abrir a edição direta
                  </span>
                </div>
              </div>
              <span
                className={`material-symbols-outlined text-[20px] text-fg-muted transition-transform shrink-0 ${
                  activeSection === 'drafts' ? 'rotate-180 text-[var(--accent-primary-text)]' : ''
                }`}
              >
                expand_more
              </span>
            </button>
            {activeSection === 'drafts' && <div className="px-1 pb-2">{renderPersonalDraftsList()}</div>}
          </section>

          <section className="backdrop-card backdrop-card-compact py-1">
            <button
              type="button"
              onClick={() => toggleSection('criacao')}
              aria-expanded={activeSection === 'criacao'}
              className="w-full flex items-center justify-between py-3 text-left hover:bg-surface-hover/40 px-1 rounded-lg transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="material-symbols-outlined text-[22px] text-[var(--accent-primary-text)] shrink-0">
                  palette
                </span>
                <div className="min-w-0">
                  <span className="text-sm font-black text-fg block">Criar nova arte</span>
                  <span className="text-[11px] text-fg-muted block truncate">
                    Começar do zero ou usar um modelo pessoal
                  </span>
                </div>
              </div>
              <span
                className={`material-symbols-outlined text-[20px] text-fg-muted transition-transform shrink-0 ${
                  activeSection === 'criacao' ? 'rotate-180 text-[var(--accent-primary-text)]' : ''
                }`}
              >
                expand_more
              </span>
            </button>
            {activeSection === 'criacao' && <div className="px-1">{renderCreateMaterialBody()}</div>}
          </section>
        </div>
      ) : isSimple ? (
        /* ESCOPO ORGANIZAÇÃO — MODO SIMPLES (apenas Criar e Continuar; ao clicar exibe as opções) */
        <div className="space-y-4">
          <div className="divide-y divide-border-subtle backdrop-card-list">
            {/* Opção 1: Criar */}
            <section className="backdrop-card backdrop-card-compact py-1">
              <button
                type="button"
                onClick={() => {
                  setQuickError(null);
                  toggleSection('criacao');
                }}
                aria-expanded={activeSection === 'criacao' || activeSection === 'sugestao'}
                className="w-full flex items-center justify-between py-3.5 px-1 text-left hover:bg-surface-hover/40 rounded-lg transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="material-symbols-outlined text-[22px] text-[var(--accent-primary-text)] shrink-0">
                    add_circle
                  </span>
                  <div className="min-w-0">
                    <span className="text-sm font-black text-fg block">Criar</span>
                    <span className="text-[11px] text-fg-muted block truncate">
                      Começar uma ideia com a equipe, criar do zero ou usar um modelo
                    </span>
                  </div>
                </div>
                <span
                  className={`material-symbols-outlined text-[20px] text-fg-muted transition-transform shrink-0 ${
                    activeSection === 'criacao' || activeSection === 'sugestao'
                      ? 'rotate-180 text-[var(--accent-primary-text)]'
                      : ''
                  }`}
                >
                  expand_more
                </span>
              </button>

              {(activeSection === 'criacao' || activeSection === 'sugestao') && (
                <div className="px-1 pt-2 pb-3 space-y-3 animate-in fade-in">
                  <div className="inline-flex items-center gap-1 rounded-xl border border-border-subtle backdrop-card-inner p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setQuickError(null);
                        setSimpleCreateMode('ideia');
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        simpleCreateMode === 'ideia'
                          ? 'bg-accent-primary text-on-accent-primary'
                          : 'text-fg-secondary hover:text-fg'
                      }`}
                    >
                      Planejar ideia
                    </button>
                    <button
                      type="button"
                      onClick={() => setSimpleCreateMode('material')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        simpleCreateMode === 'material'
                          ? 'bg-accent-primary text-on-accent-primary'
                          : 'text-fg-secondary hover:text-fg'
                      }`}
                    >
                      Criar material / modelo
                    </button>
                  </div>

                  {simpleCreateMode === 'ideia'
                    ? renderQuickIdeaForm(false)
                    : renderCreateMaterialBody()}
                </div>
              )}
            </section>

            {/* Opção 2: Continuar */}
            <section className="backdrop-card backdrop-card-compact py-1">
              <button
                type="button"
                onClick={() => toggleSection('continue')}
                aria-expanded={isContinueSectionOpen}
                className="w-full flex items-center justify-between py-3.5 px-1 text-left hover:bg-surface-hover/40 rounded-lg transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="material-symbols-outlined text-[22px] text-[var(--accent-secondary-text)] shrink-0">
                    folder_open
                  </span>
                  <div className="min-w-0">
                    <span className="text-sm font-black text-fg block">Continuar</span>
                    <span className="text-[11px] text-fg-muted block truncate">
                      {orgProjects.length} materiais em andamento • {drafts.length}/3 rascunhos salvos
                    </span>
                  </div>
                </div>
                <span
                  className={`material-symbols-outlined text-[20px] text-fg-muted transition-transform shrink-0 ${
                    isContinueSectionOpen
                      ? 'rotate-180 text-[var(--accent-primary-text)]'
                      : ''
                  }`}
                >
                  expand_more
                </span>
              </button>

              {isContinueSectionOpen && (
                <div className="px-1 pt-2 pb-4 space-y-4 animate-in fade-in">
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted block">
                      Materiais da equipe ({orgProjects.length})
                    </span>
                    {orgProjects.length === 0 ? (
                      <p className="text-xs text-fg-muted py-2">
                        Nenhum material em andamento ainda. Clique em <strong>Criar</strong> acima para começar o primeiro.
                      </p>
                    ) : (
                      <div className="divide-y divide-border-subtle">
                        {orgProjects.slice(0, 10).map((p) => (
                          <div
                            key={p.id}
                            className="w-full flex items-center justify-between gap-2 py-2.5 px-1 hover:bg-surface-hover/40 rounded-lg transition-colors group"
                          >
                            <button
                              type="button"
                              onClick={() => openProject(p.id)}
                              className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left cursor-pointer"
                            >
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-fg block truncate">
                                {p.title}
                              </span>
                              <span className="text-[10px] text-fg-muted block truncate">
                                {STUDIO_PROJECT_TYPE_LABELS[p.project_type] || p.project_type}
                                {p.subteam_name ? ` • ${p.subteam_name}` : ''}
                              </span>
                            </div>
                              <span className="text-[11px] font-bold text-[var(--accent-primary-text)] shrink-0">
                                Abrir →
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setTransferSource({
                                  type: 'project',
                                  id: p.id,
                                  title: p.title,
                                  orgSlug: orgSlug ?? null,
                                })
                              }
                              title="Mover / Copiar / Duplicar"
                              className="p-1 rounded-lg text-fg-muted hover:text-fg hover:bg-surface cursor-pointer opacity-70 group-hover:opacity-100 shrink-0"
                            >
                              <span className="material-symbols-outlined text-[14px]">more_horiz</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="pt-2 border-t border-border-subtle space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted block">
                      Meus rascunhos rápidos ({drafts.length}/3)
                    </span>
                    {renderPersonalDraftsList()}
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      ) : (
        /* ESCOPO ORGANIZAÇÃO — MODO COMPLEXO (plano por padrão; cards únicos automáticos em Show/HS) */
        <div className="divide-y divide-border-subtle backdrop-card-list">
          {/* Projetos da Organização (Kanban 5 fases + Supervisão) */}
          {organizationId && (
            <section className="backdrop-card backdrop-card-compact py-1">
              <button
                type="button"
                onClick={() => toggleSection('projects')}
                aria-expanded={activeSection === 'projects'}
                className="w-full flex items-center justify-between py-3 px-1 text-left hover:bg-surface-hover/40 rounded-lg transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="material-symbols-outlined text-[22px] text-[var(--accent-primary-text)] shrink-0">
                    view_kanban
                  </span>
                  <div className="min-w-0">
                    <span className="text-sm font-black text-fg block">
                      Projetos da Organização ({orgProjects.length})
                    </span>
                    <span className="text-[11px] text-fg-muted block truncate">
                      Kanban completo, Revisão, Aprovados e Rascunhos da Equipe
                    </span>
                  </div>
                </div>
                <span
                  className={`material-symbols-outlined text-[20px] text-fg-muted transition-transform shrink-0 ${
                    activeSection === 'projects'
                      ? 'rotate-180 text-[var(--accent-primary-text)]'
                      : ''
                  }`}
                >
                  expand_more
                </span>
              </button>
              {activeSection === 'projects' && (
                <div className="pt-2 pb-4 px-1 animate-in fade-in">
                  <StudioOrgProjectsHub
                    organizationId={organizationId}
                    orgSlug={effectiveSlug}
                    userOrganizations={userOrganizations}
                    promotingDraft={promotingDraft}
                    onClearPromotingDraft={() => setPromotingDraft(null)}
                  />
                </div>
              )}
            </section>
          )}

          {/* Meus Rascunhos */}
          <section className="backdrop-card backdrop-card-compact py-1">
            <button
              type="button"
              onClick={() => toggleSection('drafts')}
              aria-expanded={activeSection === 'drafts'}
              className="w-full flex items-center justify-between py-3 px-1 text-left hover:bg-surface-hover/40 rounded-lg transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="material-symbols-outlined text-[22px] text-[var(--accent-secondary-text)] shrink-0">
                  drafts
                </span>
                <div className="min-w-0">
                  <span className="text-sm font-black text-fg block">
                    Meus Rascunhos ({drafts.length}/3)
                  </span>
                  <span className="text-[11px] text-fg-muted block truncate">
                    Slots locais/nuvem prontos para edição ou promoção para projeto
                  </span>
                </div>
              </div>
              <span
                className={`material-symbols-outlined text-[20px] text-fg-muted transition-transform shrink-0 ${
                  activeSection === 'drafts'
                    ? 'rotate-180 text-[var(--accent-primary-text)]'
                    : ''
                }`}
              >
                expand_more
              </span>
            </button>
            {activeSection === 'drafts' && (
              <div className="pt-1 pb-3 px-1 animate-in fade-in">{renderPersonalDraftsList()}</div>
            )}
          </section>

          {/* 1. Sugestão */}
          <section className="backdrop-card backdrop-card-compact py-1">
            <button
              type="button"
              onClick={() => {
                setQuickError(null);
                toggleSection('sugestao');
              }}
              aria-expanded={activeSection === 'sugestao'}
              className="w-full flex items-center justify-between py-3 px-1 text-left hover:bg-surface-hover/40 rounded-lg transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="material-symbols-outlined text-[22px] text-[var(--accent-primary-text)] shrink-0">
                  lightbulb
                </span>
                <div className="min-w-0">
                  <span className="text-sm font-black text-fg block">1. Sugestão</span>
                  <span className="text-[11px] text-fg-muted block truncate">
                    Propor ideia com objetivos e metodologia ({orgProjects.filter((p) => p.phase === 'sugestao').length})
                  </span>
                </div>
              </div>
              <span
                className={`material-symbols-outlined text-[20px] text-fg-muted transition-transform shrink-0 ${
                  activeSection === 'sugestao'
                    ? 'rotate-180 text-[var(--accent-primary-text)]'
                    : ''
                }`}
              >
                expand_more
              </span>
            </button>
            {activeSection === 'sugestao' && <div className="px-1">{renderQuickIdeaForm(true)}</div>}
          </section>

          {/* 2. Elaboração */}
          <section className="backdrop-card backdrop-card-compact py-1">
            <button
              type="button"
              onClick={() => {
                setQuickError(null);
                toggleSection('elaboracao');
              }}
              aria-expanded={activeSection === 'elaboracao'}
              className="w-full flex items-center justify-between py-3 px-1 text-left hover:bg-surface-hover/40 rounded-lg transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="material-symbols-outlined text-[22px] text-[var(--accent-secondary-text)] shrink-0">
                  edit_note
                </span>
                <div className="min-w-0">
                  <span className="text-sm font-black text-fg block">2. Elaboração</span>
                  <span className="text-[11px] text-fg-muted block truncate">
                    Roteiros e propostas colaborativas com branches ({orgProjects.filter((p) => p.phase === 'elaboracao').length})
                  </span>
                </div>
              </div>
              <span
                className={`material-symbols-outlined text-[20px] text-fg-muted transition-transform shrink-0 ${
                  activeSection === 'elaboracao'
                    ? 'rotate-180 text-[var(--accent-primary-text)]'
                    : ''
                }`}
              >
                expand_more
              </span>
            </button>
            {activeSection === 'elaboracao' && (
              <div className="pt-3 pb-4 px-1 space-y-3 animate-in fade-in">
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={quickTitle}
                    onChange={(e) => setQuickTitle(e.target.value)}
                    placeholder="Título do roteiro ou proposta..."
                    className="flex-1 px-3 py-2 rounded-xl backdrop-card-inner border border-border-subtle text-xs text-fg focus:outline-none focus:border-accent-primary"
                  />
                  <button
                    type="button"
                    disabled={quickCreating}
                    onClick={() => handleQuickCreateProject('elaboracao')}
                    className="px-4 py-2 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold text-xs disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {quickCreating ? 'Abrindo...' : 'Iniciar Roteiro →'}
                  </button>
                </div>
                {quickError && <p className="text-xs text-rose-600 dark:text-rose-400 font-bold">{quickError}</p>}
                {orgProjects.filter((p) => p.phase === 'elaboracao').length > 0 && (
                  <div className="pt-2 border-t border-border-subtle space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted block">
                      Em Elaboração
                    </span>
                    <div className="divide-y divide-border-subtle">
                      {orgProjects
                        .filter((p) => p.phase === 'elaboracao')
                        .slice(0, 4)
                        .map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => openProject(p.id)}
                            className="w-full flex items-center justify-between py-2 px-1 hover:bg-surface-hover/50 text-xs text-left cursor-pointer"
                          >
                            <span className="font-bold text-fg truncate">{p.title}</span>
                            <span className="text-[11px] text-[var(--accent-primary-text)] font-bold shrink-0">
                              Editar texto →
                            </span>
                          </button>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 3. Criação & Modelos */}
          <section className="backdrop-card backdrop-card-compact py-1">
            <button
              type="button"
              onClick={() => toggleSection('criacao')}
              aria-expanded={activeSection === 'criacao'}
              className="w-full flex items-center justify-between py-3 px-1 text-left hover:bg-surface-hover/40 rounded-lg transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="material-symbols-outlined text-[22px] text-[var(--accent-primary-text)] shrink-0">
                  palette
                </span>
                <div className="min-w-0">
                  <span className="text-sm font-black text-fg block">3. Criação &amp; Nova Arte</span>
                  <span className="text-[11px] text-fg-muted block truncate">
                    Começar do zero ou usar o padrão da organização
                  </span>
                </div>
              </div>
              <span
                className={`material-symbols-outlined text-[20px] text-fg-muted transition-transform shrink-0 ${
                  activeSection === 'criacao'
                    ? 'rotate-180 text-[var(--accent-primary-text)]'
                    : ''
                }`}
              >
                expand_more
              </span>
            </button>
            {activeSection === 'criacao' && <div className="px-1">{renderCreateMaterialBody()}</div>}
          </section>
        </div>
      )}

      {/* Modal de Configuração de Tela Inicial Padrão (1 nível bg-surface, linhas planas) */}
      {showConfigModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs animate-in fade-in"
          role="dialog"
          aria-modal="true"
          aria-label="Configurar Tela Inicial Padrão"
        >
          <div className="bg-surface border border-border-subtle rounded-2xl p-5 max-w-md w-full space-y-4 shadow-2xl text-fg">
            <div className="flex items-center justify-between border-b border-border-subtle pb-3">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-[20px] text-[var(--accent-primary-text)]">
                  settings
                </span>
                <h3 className="font-bold text-sm">Configurar Tela Inicial Padrão</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                aria-label="Fechar modal"
                className="p-1 text-fg-muted hover:text-fg rounded-lg cursor-pointer"
              >
                <span className="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>

            <p className="text-xs text-fg-muted">
              Defina um modelo base para ser carregado automaticamente toda vez que você iniciar uma nova arte.
            </p>

            {savedDefaultTemplate ? (
              <div className="py-2.5 border-y border-border-subtle flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-xs font-bold text-fg block truncate">
                    {savedDefaultTemplate.title}
                  </span>
                  <span className="text-[10px] text-fg-muted">
                    {savedDefaultTemplate.layers.length} camadas • {savedDefaultTemplate.aspectRatio}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    localStorage.removeItem(storageDefaultKey);
                    void adapter.auth
                      .getUserFeatureConfig?.()
                      .then((cfg) => {
                        const curMap = {
                          ...(cfg?.studio_default_template as Record<string, unknown> | undefined),
                        };
                        delete curMap[effectiveScopeKey];
                        return adapter.auth.mergeUserFeatureConfig?.({
                          studio_default_template: curMap,
                        });
                      })
                      .catch(() => {});
                    setShowConfigModal(false);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 border border-rose-500/30 cursor-pointer shrink-0"
                >
                  Remover Padrão
                </button>
              </div>
            ) : (
              <div className="py-3 border-y border-dashed border-border-subtle text-center text-xs text-fg-muted">
                Nenhum padrão configurado. O editor inicia em branco com 0 camadas.
              </div>
            )}

            {drafts.length > 0 && (
              <div className="space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-fg-muted">
                  Definir a partir de um rascunho salvo:
                </span>
                <div className="divide-y divide-border-subtle max-h-40 overflow-y-auto pr-1">
                  {drafts.map((d) => (
                    <div
                      key={d.dbId || d.draftId || d.id || d.slotIndex}
                      className="py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="truncate">{d.title || `Rascunho ${d.slotIndex}`}</span>
                      <button
                        type="button"
                        onClick={() => {
                          const targetSlide = d.slides[0];
                          if (!targetSlide) return;
                          const sanitized = sanitizeCustomTemplate(targetSlide);
                          if (sanitized.ok) {
                            localStorage.setItem(
                              storageDefaultKey,
                              JSON.stringify(sanitized.sanitized)
                            );
                            void adapter.auth
                              .mergeUserFeatureConfig?.({
                                studio_default_template: {
                                  [effectiveScopeKey]: sanitized.sanitized,
                                },
                              })
                              .catch(() => {});
                            setShowConfigModal(false);
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover cursor-pointer shrink-0"
                      >
                        Tornar Padrão
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-border-subtle">
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold text-fg-secondary hover:text-fg cursor-pointer"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de confirmação caso os 3 rascunhos estejam ocupados */}
      {pendingAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs animate-in fade-in"
          role="dialog"
          aria-modal="true"
          aria-label="Limite de rascunhos atingido"
        >
          <div className="bg-surface border border-border-subtle rounded-2xl p-5 max-w-sm w-full space-y-4 shadow-2xl text-fg">
            <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
              <span className="material-symbols-outlined text-[22px]">warning</span>
              <h3 className="font-bold text-sm">Limite de rascunhos (3/3)</h3>
            </div>
            <p className="text-xs text-fg-secondary">
              Você já atingiu o limite de 3 rascunhos salvos. Criar um novo rascunho irá substituir o mais antigo se você salvar. Deseja continuar?
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-border-subtle">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold text-fg-secondary hover:text-fg cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const act = pendingAction;
                  setPendingAction(null);
                  act();
                }}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover cursor-pointer"
              >
                Continuar mesmo assim
              </button>
            </div>
          </div>
        </div>
      )}
      <StudioTransferModal
        open={Boolean(transferSource)}
        source={transferSource}
        organizations={
          userOrganizations.length > 0
            ? userOrganizations
                .filter((o): o is DimensionOrganizationInput & { id: string; slug: string; name: string } =>
                  Boolean(o.id && o.slug && o.name)
                )
            : organizationId && orgSlug
              ? [{ id: organizationId, name: orgSlug, slug: orgSlug }]
              : []
        }
        defaultOrgId={organizationId}
        availableProjects={orgProjects.map((p) => ({
          id: p.id,
          title: p.title,
          organization_id: p.organization_id ?? undefined,
        }))}
        onClose={() => setTransferSource(null)}
        onSuccess={() => {
          setTransferSource(null);
        }}
      />
    </div>
  );
}

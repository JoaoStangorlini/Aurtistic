// Este programa é um software livre (Licença AGPLv3)
'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
import { useOptionalStudio } from './StudioContext';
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
import {
  mergeDimensionsWithOrganizations,
  normalizeDimensionKey,
  type DimensionOrganizationInput,
  type MergedDimensionOption,
} from '../lib/dimensions-helper';
import { useOrganizationBrand } from './OrganizationBrandProvider';
import { StudioTagPicker, type StudioTagItem } from './StudioTagPicker';
import type { OrganizationMember, OrganizationSubteam } from '../types/organizations';
import type {
  ProjectVisibility,
  StudioApprovalCapabilities,
  StudioProjectFolder,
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
  organizationId: string | null;
  orgSlug: string;
  userOrganizations?: DimensionOrganizationInput[];
  promotingDraft?: StudioDraft | null;
  onClearPromotingDraft?: () => void;
  onOpenProject?: (projectId: string) => void;
}

export function StudioOrgProjectsHub({
  organizationId,
  orgSlug,
  userOrganizations,
  promotingDraft = null,
  onClearPromotingDraft,
  onOpenProject,
}: StudioOrgProjectsHubProps) {
  const isPersonal = !organizationId;
  const adapter = useStudioHostAdapter();
  const { tokens } = useOrganizationBrand();
  const studio = useOptionalStudio();
  const [loadedOrgs, setLoadedOrgs] = useState<DimensionOrganizationInput[]>([]);
  const handleOpenProject = useCallback(
    (projectId: string) => {
      if (onOpenProject) {
        onOpenProject(projectId);
      } else {
        studio?.openProject(projectId);
      }
    },
    [onOpenProject, studio]
  );
  const reconciledScopeRef = useRef<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [projects, setProjects] = useState<StudioProjectSummary[]>([]);
  const [folders, setFolders] = useState<StudioProjectFolder[]>([]);
  const [subteams, setSubteams] = useState<OrganizationSubteam[]>([]);
  const [members, setMembers] = useState<OrganizationMember[]>([]);
  const [caps, setCaps] = useState<StudioApprovalCapabilities | null>(null);

  const [layout, setLayout] = useState<'kanban' | 'list'>('kanban');
  const [search, setSearch] = useState('');
  const [subteamFilter, setSubteamFilter] = useState('');
  const [dimensaoFilter, setDimensaoFilter] = useState('');
  const [folderFilter, setFolderFilter] = useState<'all' | 'none' | string>('all');
  const [onlyPendingApproval, setOnlyPendingApproval] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  const [supervisorOpen, setSupervisorOpen] = useState(false);
  const [driveOpen, setDriveOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newType, setNewType] = useState<StudioProjectType>('post');
  const [newSubteamId, setNewSubteamId] = useState('');
  const [newVisibility, setNewVisibility] = useState<ProjectVisibility>('org');
  const [newFolderId, setNewFolderId] = useState('');
  const [newDimensao, setNewDimensao] = useState('');
  const [newObjectives, setNewObjectives] = useState('');
  const [newMethodology, setNewMethodology] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [folderFormOpen, setFolderFormOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [folderParentId, setFolderParentId] = useState('');
  const [folderDimensao, setFolderDimensao] = useState('');
  const [savingFolder, setSavingFolder] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editingFolderName, setEditingFolderName] = useState('');
  const [editingFolderDimensao, setEditingFolderDimensao] = useState('');
  const [projectTagsMap, setProjectTagsMap] = useState<Record<string, StudioTagItem[]>>({});
  const [folderTagsMap, setFolderTagsMap] = useState<Record<string, StudioTagItem[]>>({});

  const loadProjects = useCallback(async () => {
    setLoading(true);
    const [res, foldersRes] = await Promise.all([
      adapter.projects.list(organizationId),
      adapter.projects.listFolders ? adapter.projects.listFolders(organizationId) : Promise.resolve({ ok: true, folders: [] }),
    ]);
    if (res.ok) {
      setProjects(res.projects);
      if (res.subteams) setSubteams(res.subteams);
      if (res.members) setMembers(res.members);
      if (res.capabilities !== undefined) setCaps(res.capabilities);
    }
    if (foldersRes.ok) {
      setFolders(foldersRes.folders || []);
    }
    if (adapter.tags) {
      const projectIds = (res.ok ? res.projects : []).map((p) => p.id);
      const folderIds = (foldersRes.ok ? foldersRes.folders || [] : []).map((f) => f.id);
      const [pTagsRes, fTagsRes] = await Promise.all([
        projectIds.length > 0
          ? adapter.tags.listEntityBatch({ entityType: 'project', entityIds: projectIds, organizationId })
          : Promise.resolve({ ok: true, tagsByEntity: {} }),
        folderIds.length > 0
          ? adapter.tags.listEntityBatch({ entityType: 'folder', entityIds: folderIds, organizationId })
          : Promise.resolve({ ok: true, tagsByEntity: {} }),
      ]);
      if (pTagsRes.ok) setProjectTagsMap(pTagsRes.tagsByEntity);
      if (fTagsRes.ok) setFolderTagsMap(fTagsRes.tagsByEntity);
    }
    setLoading(false);
  }, [organizationId, adapter]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    if (userOrganizations && userOrganizations.length > 0) return;
    if (!adapter.projects.listUserOrganizations) return;
    let cancelled = false;
    void adapter.projects.listUserOrganizations().then((orgs) => {
      if (!cancelled && Array.isArray(orgs)) {
        setLoadedOrgs(orgs);
      }
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userOrganizations, adapter]);

  useEffect(() => {
    if (loading || !adapter.projects.reconcilePendingVault) return;
    const scopeKey = organizationId || 'personal';
    if (reconciledScopeRef.current === scopeKey) return;

    const hasPending =
      folders.some((f) => f.vault_sync_status === 'pending') ||
      projects.some((p) => p.vault_sync_status === 'pending');

    if (!hasPending) return;
    reconciledScopeRef.current = scopeKey;

    let cancelled = false;
    void adapter.projects.reconcilePendingVault(organizationId).then((res) => {
      if (!cancelled && res.ok && (res.reconciledFolders > 0 || res.reconciledProjects > 0)) {
        void loadProjects();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loading, folders, projects, organizationId, adapter, loadProjects]);

  const effectiveOrganizations = useMemo<DimensionOrganizationInput[]>(() => {
    const base = userOrganizations && userOrganizations.length > 0 ? userOrganizations : loadedOrgs;
    if (!organizationId || !orgSlug || orgSlug === 'personal') return base;
    const hasCurrent = base.some((o) => o.id === organizationId);
    if (hasCurrent) {
      return base.map((o) =>
        o.id === organizationId
          ? { ...o, primary_color: o.primary_color ?? tokens.primaryColor }
          : o
      );
    }
    return [
      ...base,
      {
        id: organizationId,
        name: orgSlug,
        slug: orgSlug,
        primary_color: tokens.primaryColor,
      },
    ];
  }, [userOrganizations, loadedOrgs, organizationId, orgSlug, tokens.primaryColor]);

  const mergedDimensoes = useMemo<MergedDimensionOption[]>(() => {
    const set = new Set<string>();
    for (const f of folders) {
      if (f.dimensao?.trim()) set.add(f.dimensao.trim());
    }
    for (const p of projects) {
      if (p.dimensao?.trim()) set.add(p.dimensao.trim());
    }
    const sorted = Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    return mergeDimensionsWithOrganizations(sorted, effectiveOrganizations);
  }, [folders, projects, effectiveOrganizations]);

  const filteredFolders = useMemo(() => {
    const q = search.trim().toLowerCase();
    const targetDim = dimensaoFilter ? normalizeDimensionKey(dimensaoFilter) : '';
    return folders.filter((f) => {
      if (targetDim && normalizeDimensionKey(f.dimensao || '') !== targetDim) return false;
      if (q && !f.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [folders, dimensaoFilter, search]);

  const foldersById = useMemo(() => {
    const map = new Map<string, StudioProjectFolder>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (!showArchived && p.phase === 'arquivado') return false;
      if (showArchived && p.phase !== 'arquivado') return false;
      if (subteamFilter && p.subteam_id !== subteamFilter) return false;
      if (folderFilter === 'none' && p.folder_id) return false;
      if (folderFilter !== 'all' && folderFilter !== 'none' && p.folder_id !== folderFilter) return false;
      if (dimensaoFilter) {
        const targetDim = normalizeDimensionKey(dimensaoFilter);
        const projDim = normalizeDimensionKey(p.dimensao || '');
        const folderDim = p.folder_id ? normalizeDimensionKey(foldersById.get(p.folder_id)?.dimensao || '') : '';
        if (projDim !== targetDim && folderDim !== targetDim) return false;
      }
      if (q && !p.title.toLowerCase().includes(q)) return false;
      if (onlyPendingApproval && caps) {
        if (p.phase === 'elaboracao') return caps.canApproveScript;
        if (p.phase === 'revisao') return caps.canApproveFinal;
        if (p.phase === 'sugestao') return caps.canApproveIdea;
        return false;
      }
      return true;
    });
  }, [projects, search, subteamFilter, folderFilter, dimensaoFilter, foldersById, onlyPendingApproval, showArchived, caps]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    if (!isPersonal && newVisibility === 'subteam' && !newSubteamId) {
      setCreateError('Selecione uma subequipe.');
      return;
    }
    setCreateError(null);
    setCreating(true);
    try {
      const res = await adapter.projects.create({
        organizationId,
        folderId: newFolderId || (folderFilter !== 'all' && folderFilter !== 'none' ? folderFilter : null),
        dimensao: newDimensao.trim() || dimensaoFilter || null,
        title: newTitle.trim(),
        projectType: newType,
        subteamId: isPersonal ? null : newSubteamId || null,
        visibility: isPersonal ? 'org' : newVisibility,
        objectivesMarkdown: newObjectives,
        methodologyMarkdown: newMethodology,
      });
      if (res.ok && res.project) {
        setCreateOpen(false);
        setNewTitle('');
        setNewDimensao('');
        setNewFolderId('');
        setNewObjectives('');
        setNewMethodology('');
        void loadProjects();
        handleOpenProject(res.project.id);
      } else {
        setCreateError(res.error || 'Não foi possível criar o projeto.');
      }
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Erro inesperado ao criar o projeto.');
    } finally {
      setCreating(false);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!folderName.trim() || !adapter.projects.createFolder) return;
    setFolderError(null);
    setSavingFolder(true);
    try {
      const res = await adapter.projects.createFolder({
        organizationId,
        name: folderName.trim(),
        parentFolderId: folderParentId || null,
        dimensao: folderDimensao.trim() || null,
      });
      if (res.ok) {
        setFolderName('');
        setFolderParentId('');
        setFolderDimensao('');
        setFolderFormOpen(false);
        void loadProjects();
      } else {
        setFolderError(res.error || 'Não foi possível criar a pasta.');
      }
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'Erro inesperado ao criar a pasta.');
    } finally {
      setSavingFolder(false);
    }
  };

  const handleSaveEditFolder = async (folderId: string) => {
    if (!editingFolderName.trim() || !adapter.projects.updateFolder) return;
    const res = await adapter.projects.updateFolder({
      folderId,
      name: editingFolderName.trim(),
      dimensao: editingFolderDimensao.trim() || null,
    });
    if (res.ok) {
      setEditingFolderId(null);
      void loadProjects();
    }
  };

  const handleDeleteFolder = async (folder: StudioProjectFolder) => {
    if (!adapter.projects.deleteFolder) return;
    const confirmed = window.confirm(
      `Mover a pasta "${folder.name}" para a lixeira do Cofre (.trash)? Os projetos dentro dela continuarão disponíveis sem pasta.`
    );
    if (!confirmed) return;
    const res = await adapter.projects.deleteFolder(folder.id);
    if (res.ok) {
      if (folderFilter === folder.id) setFolderFilter('all');
      void loadProjects();
    }
  };

  const handleMoveProjectFolder = async (projectId: string, folderId: string | null) => {
    if (!adapter.projects.moveToFolder) return;
    const res = await adapter.projects.moveToFolder({ projectId, folderId });
    if (res.ok) {
      void loadProjects();
    }
  };

  const handleUpdateProjectDimensao = async (projectId: string, dimensao: string | null) => {
    const res = await adapter.projects.updateMeta({
      projectId,
      dimensao: dimensao?.trim() || null,
    });
    if (res.ok) {
      void loadProjects();
    }
  };

  const handlePromoteDraft = async (payload: StudioPromoteDraftPayload) => {
    if (!organizationId) {
      return { ok: false, error: 'Selecione uma organização para promover este rascunho.' };
    }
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
      studio?.deleteDraftSlot(payload.draft.slotIndex);
    }
    onClearPromotingDraft?.();
    handleOpenProject(res.project.id);
    return { ok: true };
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-border-subtle">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined text-[20px] text-[var(--accent-primary-text)]">view_kanban</span>
          <div>
            <h2 className="text-xs sm:text-sm font-black uppercase tracking-wider text-fg">
              {isPersonal ? 'Projetos Pessoais' : 'Projetos da Organização'}
            </h2>
            <p className="text-[10px] text-fg-muted">
              {isPersonal
                ? 'Isolados no seu Cofre pessoal • Pastas, branches e dimensões'
                : 'Visível para toda a equipe • Da sugestão até a aprovação final'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap text-xs">
          {!isPersonal && (
            <button
              type="button"
              onClick={() => setDriveOpen(true)}
              className="px-2.5 py-1.5 rounded-xl border border-border-subtle text-fg-secondary hover:text-fg hover:bg-surface-hover font-bold cursor-pointer flex items-center gap-1"
            >
              <span className="material-symbols-outlined text-[15px]">folder_shared</span>
              <span>Drive da Org</span>
            </button>
          )}
          {!isPersonal && caps?.canViewAllDrafts && (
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
            onClick={() => setFolderFormOpen((v) => !v)}
            className="px-2.5 py-1.5 rounded-xl border border-border-subtle text-fg-secondary hover:text-fg hover:bg-surface-hover font-bold cursor-pointer flex items-center gap-1"
          >
            <span className="material-symbols-outlined text-[15px]">create_new_folder</span>
            <span>+ Pasta</span>
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen((v) => !v)}
            className="px-3 py-1.5 rounded-xl bg-accent-primary text-on-accent-primary hover:bg-accent-primary-hover font-bold cursor-pointer"
          >
            + Novo Projeto
          </button>
        </div>
      </div>

      {/* Formulário Rápido de Nova Pasta */}
      {folderFormOpen && (
        <form
          onSubmit={handleCreateFolder}
          className="py-2.5 px-3 rounded-xl backdrop-card-inner border border-border-subtle space-y-2 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="text"
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              placeholder="Nome da pasta..."
              className="px-3 py-1.5 rounded-lg bg-surface border border-border-subtle text-fg"
            />
            <select
              value={folderParentId}
              onChange={(e) => setFolderParentId(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-surface border border-border-subtle text-fg"
            >
              <option value="">Raiz (sem pasta pai)</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  Dentro de: {f.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={folderDimensao}
              onChange={(e) => setFolderDimensao(e.target.value)}
              placeholder="Dimensão (opcional, ex.: Física, Arte)..."
              className="px-3 py-1.5 rounded-lg bg-surface border border-border-subtle text-fg"
            />
          </div>
          {folderError && (
            <p className="text-xs text-danger font-medium">{folderError}</p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setFolderError(null);
                setFolderFormOpen(false);
              }}
              className="px-2.5 py-1 rounded-lg border border-border-subtle text-fg-muted hover:text-fg cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingFolder || !folderName.trim()}
              className="px-3 py-1 rounded-lg bg-accent-primary text-on-accent-primary font-bold cursor-pointer disabled:opacity-50"
            >
              {savingFolder ? 'Criando...' : 'Criar Pasta'}
            </button>
          </div>
        </form>
      )}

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
                value={newFolderId}
                onChange={(e) => setNewFolderId(e.target.value)}
                className="px-3 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-fg"
              >
                <option value="">Sem pasta (Raiz)</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    Pasta: {f.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={newDimensao}
                onChange={(e) => setNewDimensao(e.target.value)}
                placeholder="Dimensão (opcional)..."
                className="px-3 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-fg w-40"
              />
              {!isPersonal && (
                <>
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
                </>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setCreateError(null);
                  setCreateOpen(false);
                }}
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
          {createError && (
            <p className="text-xs text-danger font-medium pt-1">{createError}</p>
          )}
        </form>
      )}

      {/* Barra de Pastas + Filtro Rápido por Dimensão */}
      {(folders.length > 0 || mergedDimensoes.length > 0) && (
        <div className="space-y-2 py-1">
          {folders.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setFolderFilter('all')}
                className={`px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                  folderFilter === 'all'
                    ? 'border-accent-primary bg-accent-primary/15 text-[var(--accent-primary-text)] font-bold'
                    : 'border-border-subtle text-fg-muted hover:text-fg'
                }`}
              >
                Todas as pastas
              </button>
              <button
                type="button"
                onClick={() => setFolderFilter('none')}
                className={`px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                  folderFilter === 'none'
                    ? 'border-accent-primary bg-accent-primary/15 text-[var(--accent-primary-text)] font-bold'
                    : 'border-border-subtle text-fg-muted hover:text-fg'
                }`}
              >
                Sem pasta
              </button>
              {filteredFolders.map((f) =>
                editingFolderId === f.id ? (
                  <span
                    key={f.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-accent-primary bg-surface"
                  >
                    <input
                      type="text"
                      value={editingFolderName}
                      onChange={(e) => setEditingFolderName(e.target.value)}
                      className="w-24 px-1.5 py-0.5 text-[11px] bg-transparent border-b border-border-subtle text-fg focus:outline-none"
                    />
                    <input
                      type="text"
                      value={editingFolderDimensao}
                      onChange={(e) => setEditingFolderDimensao(e.target.value)}
                      placeholder="Dimensão"
                      className="w-20 px-1.5 py-0.5 text-[11px] bg-transparent border-b border-border-subtle text-fg focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveEditFolder(f.id)}
                      className="text-emerald-600 dark:text-emerald-400 font-bold cursor-pointer px-1"
                      title="Salvar"
                    >
                      ✓
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingFolderId(null)}
                      className="text-fg-muted hover:text-fg cursor-pointer px-1"
                      title="Cancelar"
                    >
                      ✕
                    </button>
                  </span>
                ) : (
                  <div
                    key={f.id}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border transition-colors ${
                      folderFilter === f.id
                        ? 'border-accent-primary bg-accent-primary/15 text-[var(--accent-primary-text)] font-bold'
                        : 'border-border-subtle text-fg-secondary hover:text-fg hover:bg-surface-hover'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setFolderFilter(folderFilter === f.id ? 'all' : f.id)}
                      className="inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span className="material-symbols-outlined text-[14px]">folder</span>
                      <span>{f.name}</span>
                      {f.dimensao && (
                        <span className="px-1.5 py-0.2 rounded bg-accent-secondary/15 text-[var(--accent-secondary-text)] text-[9px] font-bold">
                          {f.dimensao}
                        </span>
                      )}
                      {f.vault_sync_status === 'pending' && (
                        <span className="text-[9px] text-amber-500" title="Sincronização pendente no Cofre">
                          •
                        </span>
                      )}
                    </button>
                    <StudioTagPicker
                      entityType="folder"
                      entityId={f.id}
                      entityLabel={f.name}
                      organizationId={organizationId}
                      initialTags={folderTagsMap[f.id] || []}
                      onTagsChange={(next) => setFolderTagsMap((prev) => ({ ...prev, [f.id]: next }))}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setEditingFolderId(f.id);
                        setEditingFolderName(f.name);
                        setEditingFolderDimensao(f.dimensao || '');
                      }}
                      className="text-[10px] text-fg-muted hover:text-fg cursor-pointer pl-1"
                      title="Renomear pasta ou editar Dimensão"
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteFolder(f)}
                      className="text-[10px] text-fg-muted hover:text-red-500 cursor-pointer"
                      title="Mover pasta para lixeira do Cofre"
                    >
                      ×
                    </button>
                  </div>
                )
              )}
            </div>
          )}

          {mergedDimensoes.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-[10px] font-bold uppercase tracking-wider text-fg-muted mr-1">
                Dimensão:
              </span>
              <button
                type="button"
                onClick={() => setDimensaoFilter('')}
                className={`px-2 py-0.5 rounded-full border cursor-pointer transition-colors ${
                  !dimensaoFilter
                    ? 'border-accent-secondary bg-accent-secondary/20 text-[var(--accent-secondary-text)] font-bold'
                    : 'border-border-subtle text-fg-muted hover:text-fg'
                }`}
              >
                Todas
              </button>
              {mergedDimensoes.map((dim) => {
                const isActive = dimensaoFilter && normalizeDimensionKey(dimensaoFilter) === normalizeDimensionKey(dim.label);
                const activeStyle = isActive && dim.primary_color
                  ? {
                      borderColor: dim.primary_color,
                      backgroundColor: `${dim.primary_color}26`,
                      color: dim.primary_color,
                    }
                  : undefined;
                return (
                  <button
                    key={dim.label}
                    type="button"
                    onClick={() => setDimensaoFilter(isActive ? '' : dim.label)}
                    style={activeStyle}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border cursor-pointer transition-colors ${
                      isActive
                        ? (activeStyle ? 'font-bold' : 'border-accent-secondary bg-accent-secondary/20 text-[var(--accent-secondary-text)] font-bold')
                        : 'border-border-subtle text-fg-muted hover:text-fg'
                    }`}
                  >
                    {dim.avatar_url ? (
                      <img src={dim.avatar_url} alt="" className="w-3 h-3 rounded-full object-cover shrink-0" />
                    ) : dim.icon ? (
                      <span className="text-[10px] leading-none shrink-0">{dim.icon}</span>
                    ) : dim.primary_color ? (
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: dim.primary_color }}
                      />
                    ) : null}
                    {dim.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar projetos e pastas..."
          className="px-3 py-1.5 rounded-lg backdrop-card-inner border border-border-subtle text-fg flex-1 min-w-[160px]"
        />
        {!isPersonal && (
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
        )}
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
                      <div
                        key={p.id}
                        className="w-full text-left p-2.5 rounded-xl backdrop-card-inner border border-border-subtle hover:border-accent-primary hover:bg-surface-hover transition-colors space-y-1.5 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => handleOpenProject(p.id)}
                          className="w-full text-left font-bold text-fg line-clamp-2 cursor-pointer"
                        >
                          {p.title}
                        </button>
                        <div className="flex flex-wrap items-center gap-1 text-[10px]">
                          {p.dimensao && (
                            <span className="px-1.5 py-0.5 rounded-full bg-accent-secondary/15 text-[var(--accent-secondary-text)] font-bold">
                              {p.dimensao}
                            </span>
                          )}
                          {p.folder_id && foldersById.get(p.folder_id) && (
                            <span className="px-1.5 py-0.5 rounded bg-surface border border-border-subtle text-fg-muted">
                              📁 {foldersById.get(p.folder_id)?.name}
                            </span>
                          )}
                        </div>
                        <StudioTagPicker
                          entityType="project"
                          entityId={p.id}
                          entityLabel={p.title}
                          organizationId={organizationId}
                          initialTags={projectTagsMap[p.id] || []}
                          onTagsChange={(next) => setProjectTagsMap((prev) => ({ ...prev, [p.id]: next }))}
                        />
                        <div className="flex justify-between items-center gap-1 text-[10px] text-fg-muted">
                          <span>{isPersonal ? 'Pessoal' : p.subteam_name || 'Geral'}</span>
                          <span>
                            {p.open_branches_count} br • {p.open_comments_count} com
                          </span>
                        </div>
                        <div className="flex items-center gap-1 pt-1 border-t border-border-subtle/60">
                          <select
                            aria-label="Mover projeto para pasta"
                            value={p.folder_id || ''}
                            onChange={(e) => void handleMoveProjectFolder(p.id, e.target.value || null)}
                            className="flex-1 min-w-0 px-1.5 py-0.5 rounded bg-surface border border-border-subtle text-[10px] text-fg-muted"
                          >
                            <option value="">Sem pasta</option>
                            {folders.map((f) => (
                              <option key={f.id} value={f.id}>
                                📁 {f.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              const next = window.prompt('Dimensão do projeto (vazio para limpar):', p.dimensao || '');
                              if (next !== null) void handleUpdateProjectDimensao(p.id, next);
                            }}
                            title="Definir Dimensão"
                            className="px-1.5 py-0.5 rounded border border-border-subtle text-[10px] text-fg-muted hover:text-fg cursor-pointer shrink-0"
                          >
                            #Dim
                          </button>
                        </div>
                      </div>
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
                onClick={() => handleOpenProject(p.id)}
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

      {!isPersonal && organizationId && (
        <>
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
        </>
      )}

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
